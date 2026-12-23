import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { NodeEntry } from '../../services/hierarchy.service';
import { NodePicker } from './node-picker';

const node = (cd: number, name: string, parent: NodeEntry | null): NodeEntry => ({
  cd,
  name,
  nodeType: null,
  userCd: null,
  level: (parent?.level ?? 0) + 1,
  parentCd: parent?.cd ?? null,
  path: [...(parent?.path ?? []), name],
});
const ROOT = node(1, 'Prayagraj', null);
const ZONE_1 = node(2, 'Pda Zone 1', ROOT);
const ZONE_2 = node(3, 'Pda Zone 2', ROOT);
const YOJANA = node(4, 'Yojana 1 (Z1)', ZONE_1);

@Component({
  imports: [NodePicker],
  template: `<app-node-picker [nodes]="nodes" emptyLabel="All" (chosen)="chosen.set($event)" />`,
})
class Host {
  readonly nodes = [ROOT, ZONE_1, ZONE_2, YOJANA];
  readonly chosen = signal<NodeEntry | null | undefined>(undefined);
}

describe('NodePicker', () => {
  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const choose = (level: number, cd: string) => {
      const select = el.querySelector<HTMLSelectElement>(
        `select[aria-label="Node of level ${level}"]`,
      )!;
      select.value = cd;
      select.dispatchEvent(new Event('change'));
      fixture.detectChanges();
    };
    const press = (label: string) => {
      el.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
      fixture.detectChanges();
    };
    const options = (level: number) =>
      [...el.querySelectorAll(`select[aria-label="Node of level ${level}"] option`)].map((o) =>
        o.textContent!.trim(),
      );
    return { fixture, el, choose, press, options, host: fixture.componentInstance };
  }

  it('calls each row by the name given for its level, else "Level n"', () => {
    const fixture = TestBed.createComponent(NodePicker);
    fixture.componentRef.setInput('nodes', [ROOT, ZONE_1]);
    fixture.componentRef.setInput('levelNames', ['Authority']);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Authority');
    expect(el.querySelector('select')!.getAttribute('aria-label')).toBe('Authority');
    fixture.componentRef.setInput('levelNames', []);
    fixture.detectChanges();
    expect(el.textContent).toContain('Level 1');
  });

  it('starts with level 1, offering the top nodes and the empty choice', () => {
    const { el, options } = setup();
    expect(options(1)).toEqual(['All', 'Prayagraj']);
    expect(el.textContent).toContain('Nothing selected');
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Next level"]')!.disabled).toBe(
      true,
    );
    expect(el.querySelector('button[aria-label="Previous level"]')).toBeNull();
  });

  it('goes down a level at a time, showing the path and giving the deepest node', () => {
    const { el, choose, press, options, host } = setup();
    choose(1, '1');
    expect(host.chosen()).toEqual(ROOT);
    press('Next level');
    expect(options(2)).toEqual(['Select node', 'Pda Zone 1', 'Pda Zone 2']);
    expect(host.chosen()).toEqual(ROOT);
    expect(
      el.querySelector<HTMLSelectElement>('select[aria-label="Node of level 1"]')!.disabled,
    ).toBe(true);
    choose(2, '2');
    press('Next level');
    choose(3, '4');
    expect(host.chosen()).toEqual(YOJANA);
    expect(el.textContent).toContain('Prayagraj › Pda Zone 1 › Yojana 1 (Z1)');
    expect(el.querySelector('button[aria-label="Next level"]')).toBeNull();
  });

  it('cannot go below a node that has nothing under it', () => {
    const { el, choose, press } = setup();
    choose(1, '1');
    press('Next level');
    choose(2, '3');
    expect(el.querySelector<HTMLButtonElement>('button[aria-label="Next level"]')!.disabled).toBe(
      true,
    );
  });

  it('goes back up, and gives the node of the row above again', () => {
    const { choose, press, host, el } = setup();
    choose(1, '1');
    press('Next level');
    choose(2, '2');
    press('Previous level');
    expect(host.chosen()).toEqual(ROOT);
    expect(el.querySelectorAll('select').length).toBe(1);
    choose(1, '');
    expect(host.chosen()).toBeNull();
  });
});
