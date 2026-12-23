import { ChangeDetectionStrategy, Component } from '@angular/core';
import { mount } from './testing';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  template:
    '<button>Go</button><select id="s"><option value="a">A</option><option value="b">B</option></select>',
})
class Probe {}

describe('survey test set-up', () => {
  it('mounts a screen with a mocked API and finds its controls', async () => {
    const { el, http, button, choose, settle } = mount(Probe);
    await settle();
    expect(button('Go').tagName).toBe('BUTTON');
    choose('#s', 'b');
    expect(el.querySelector<HTMLSelectElement>('#s')!.value).toBe('b');
    http.verify();
  });
});
