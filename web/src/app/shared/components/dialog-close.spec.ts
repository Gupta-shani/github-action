import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { DialogClose } from './dialog-close';

@Component({
  imports: [DialogClose],
  template: `
    <dialog #d (close)="closed = closed + 1">
      <app-dialog-close />
      <p>Content</p>
    </dialog>
  `,
})
class Host {
  closed = 0;
}

describe('DialogClose', () => {
  it('closes the dialog it is in, with the dialog close event, and is named for screen readers', () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    dialog.showModal();
    expect(dialog.hasAttribute('open')).toBe(true);
    const button = dialog.querySelector('button') as HTMLButtonElement;
    expect(button.getAttribute('aria-label')).toBe('Close');
    button.click();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(fixture.componentInstance.closed).toBe(1);
  });
});
