import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormControl, FormGroup } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '../../core/services/auth.service';
import { type Page, ServerPaging } from '../../shared/paging';
import { CrudPage } from './crud-page';

/** A list whose every load waits until the test answers it. */
@Component({
  selector: 'app-test-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<dialog #formDialog></dialog>
    <dialog #deleteDialog></dialog>`,
})
class TestPage extends CrudPage<string> {
  protected override readonly resource = 'thing';
  protected readonly form = new FormGroup({ name: new FormControl('') });
  readonly answers: { resolve: (rows: string[]) => void; reject: (error: unknown) => void }[] = [];
  readonly stored: (string | 'new')[] = [];

  protected fetch(): Promise<string[]> {
    return new Promise((resolve, reject) => this.answers.push({ resolve, reject }));
  }
  protected fill(): void {
    // The form of this test page has nothing to fill.
  }
  protected store(row: string | 'new'): Promise<unknown> {
    this.stored.push(row);
    return Promise.resolve();
  }
  protected erase(): Promise<unknown> {
    return Promise.resolve();
  }

  reload = () => this.load();
  list = () => this.rows();
  failure = () => this.error();
  can = () => [this.canCreate(), this.canUpdate(), this.canDelete()];
  add = () => this.open('new');
  submit = () => this.save();
}

/** The same list, paged on the server. */
@Component({
  selector: 'app-test-paged-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<dialog #formDialog></dialog>
    <dialog #deleteDialog></dialog>`,
})
class PagedPage extends TestPage {
  protected override readonly paging = new ServerPaging(() => void this.load());
  readonly pages: { resolve: (page: Page<string>) => void }[] = [];
  protected override fetch(): Promise<string[]> {
    return new Promise((resolve) => this.pages.push({ resolve: resolve as never }));
  }
  pager = () => this.paging;
}

describe('CrudPage', () => {
  function setup(permissions: string[] = []) {
    HTMLDialogElement.prototype.showModal ??= function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function () {
      this.removeAttribute('open');
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: AuthService, useValue: { can: (p: string) => permissions.includes(p) } },
      ],
    });
    const fixture = TestBed.createComponent(TestPage);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('shows the answer to the latest load, and drops an earlier one that arrives late', async () => {
    const page = setup();
    const first = page.reload();
    const second = page.reload();
    page.answers[1]!.resolve(['new list']);
    await second;
    page.answers[0]!.resolve(['old list']);
    await first;
    expect(page.list()).toEqual(['new list']);
  });

  it('ignores a late failure of an earlier load, and shows a failure of the latest', async () => {
    const page = setup();
    const first = page.reload();
    const second = page.reload();
    page.answers[1]!.resolve(['rows']);
    await second;
    page.answers[0]!.reject(new HttpErrorResponse({ status: 500, error: { message: 'Old' } }));
    await first;
    expect([page.list(), page.failure()]).toEqual([['rows'], '']);
    const third = page.reload();
    page.answers[2]!.reject(
      new HttpErrorResponse({ status: 403, error: { message: 'Not allowed' } }),
    );
    await third;
    expect(page.failure()).toBe('Not allowed');
  });

  it('offers what the role allows on the resource, and saves then reloads the list', async () => {
    const page = setup(['thing.CREATE', 'thing.DELETE']);
    expect(page.can()).toEqual([true, false, true]);
    page.add();
    const saved = page.submit();
    await vi.waitFor(() => expect(page.answers.length).toBe(1));
    page.answers[0]!.resolve(['a']);
    await saved;
    expect(page.stored).toEqual(['new']);
    expect(page.list()).toEqual(['a']);
  });

  it('shows one page of a list paged on the server, and the last page when the list got shorter', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: AuthService, useValue: { can: () => false } }],
    });
    const fixture = TestBed.createComponent(PagedPage);
    fixture.detectChanges();
    const page = fixture.componentInstance;
    void page.reload();
    page.pages[0]!.resolve({ rows: ['a'], total: 60 });
    await vi.waitFor(() => expect(page.list()).toEqual(['a']));
    expect(page.pager().pages()).toBe(3);
    page.pager().go(2);
    page.pages[1]!.resolve({ rows: [], total: 40 });
    // the page asked for is gone: the last one is asked for instead, and the empty answer is not shown
    await vi.waitFor(() => expect(page.pages.length).toBe(3));
    expect([page.list(), page.pager().current()]).toEqual([['a'], 1]);
    page.pages[2]!.resolve({ rows: ['k'], total: 40 });
    await vi.waitFor(() => expect(page.list()).toEqual(['k']));
  });
});
