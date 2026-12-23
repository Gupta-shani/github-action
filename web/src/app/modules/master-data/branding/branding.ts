import {
  ChangeDetectionStrategy,
  Component,
  type WritableSignal,
  computed,
  inject,
  signal,
} from '@angular/core';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import {
  type BrandingNames,
  BrandingService,
  DEFAULT_LOGO,
  type Picture,
} from '../../../core/services/branding.service';
import { ProblemList } from '../../../shared/components/problem-list';
import { FormProblems, type Problem } from '../../../shared/form-problems';

const SESSION_ENDED = 'Your session has ended. Sign in again.';
/** What the API takes for each picture (checked here first, so a wrong file is not sent at all). */
export const PICTURE_RULES: Record<
  Picture,
  { types: string[]; bytes: number; typeError: string; sizeError: string }
> = {
  logo: {
    types: ['image/png', 'image/jpeg', 'image/webp'],
    bytes: 1024 * 1024,
    typeError: 'Choose a PNG, JPEG or WebP picture for the logo.',
    sizeError: 'The logo is larger than 1 MB. Choose a smaller one.',
  },
  background: {
    types: ['image/jpeg', 'image/webp'],
    bytes: 3 * 1024 * 1024,
    typeError: 'Choose a JPEG or WebP picture for the background.',
    sizeError: 'The background is larger than 3 MB. Choose a smaller one.',
  },
};

/** The limits the API checks on the names. */
export function nameProblems(names: Record<keyof BrandingNames, string>): Problem[] {
  const problems: Problem[] = [];
  const long = (id: string, box: string, text: string, max: number, message: string) => {
    if (text.trim().length > max) problems.push({ id, box, message });
  };
  long(
    'brand-portal',
    'Portal name',
    names.portalName,
    60,
    'The portal name can be at most 60 characters',
  );
  long(
    'brand-portal-hi',
    'Portal name in Hindi',
    names.portalNameHi,
    60,
    'The Hindi portal name can be at most 60 characters',
  );
  long(
    'brand-authority',
    'Authority full name',
    names.authorityName,
    150,
    'The authority name can be at most 150 characters',
  );
  long(
    'brand-authority-hi',
    'Authority full name in Hindi',
    names.authorityNameHi,
    150,
    'The Hindi authority name can be at most 150 characters',
  );
  return problems;
}

/**
 * Master data -> Portal branding: the logo, the portal's name and the authority's full name (English, and Hindi shown when
 * someone switches to हिंदी), and the sign-in page background. Every page shows a change on its next load; this tab at once.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-branding',
  imports: [PageHead, ProblemList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './branding.html',
})
export class BrandingPage {
  protected readonly t = t;
  protected readonly api = inject(BrandingService);
  protected readonly defaultLogo = DEFAULT_LOGO;

  protected readonly portalName = signal('');
  protected readonly portalNameHi = signal('');
  protected readonly authorityName = signal('');
  protected readonly authorityNameHi = signal('');
  protected readonly saving = signal(false);
  protected readonly namesSaved = signal('');
  protected readonly namesError = signal('');
  protected readonly names = new FormProblems(() => nameProblems(this.typed()));
  private readonly typed = computed(() => ({
    portalName: this.portalName(),
    portalNameHi: this.portalNameHi(),
    authorityName: this.authorityName(),
    authorityNameHi: this.authorityNameHi(),
  }));
  protected readonly changed = computed(() => {
    const b = this.api.branding();
    const now = this.typed();
    return (Object.keys(now) as (keyof BrandingNames)[]).some(
      (key) => now[key].trim() !== (b[key] ?? ''),
    );
  });

  protected readonly busy = signal<Picture | null>(null);
  protected readonly pictureSaved = signal('');
  protected readonly pictureError = signal('');

  constructor() {
    void this.api.load().then(() => this.undo());
  }

  /** The boxes as saved. */
  protected undo(): void {
    const b = this.api.branding();
    this.portalName.set(b.portalName ?? '');
    this.portalNameHi.set(b.portalNameHi ?? '');
    this.authorityName.set(b.authorityName ?? '');
    this.authorityNameHi.set(b.authorityNameHi ?? '');
    this.names.reset();
    this.namesError.set('');
  }

  protected async saveNames(): Promise<void> {
    if (this.saving()) return;
    this.namesError.set('');
    this.namesSaved.set('');
    if (!this.names.check()) return;
    this.saving.set(true);
    try {
      await this.api.saveNames(this.typed());
      this.undo();
      this.flash(this.namesSaved, 'Names saved. Every page shows them on its next load.');
    } catch (error) {
      this.namesError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.saving.set(false);
    }
  }

  /** A picked file is checked here, then sent at once. */
  protected async pick(picture: Picture, input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = ''; // the same file can be picked again after a refusal
    if (!file || this.busy()) return;
    this.pictureSaved.set('');
    this.pictureError.set('');
    const rules = PICTURE_RULES[picture];
    if (!rules.types.includes(file.type)) return this.pictureError.set(rules.typeError);
    if (file.size > rules.bytes) return this.pictureError.set(rules.sizeError);
    this.busy.set(picture);
    try {
      await this.api.setPicture(picture, file);
      this.flash(this.pictureSaved, picture === 'logo' ? 'Logo saved.' : 'Background saved.');
    } catch (error) {
      this.pictureError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.busy.set(null);
    }
  }

  protected async useDefault(picture: Picture): Promise<void> {
    if (this.busy()) return;
    this.pictureSaved.set('');
    this.pictureError.set('');
    this.busy.set(picture);
    try {
      await this.api.removePicture(picture);
      this.flash(
        this.pictureSaved,
        picture === 'logo' ? 'The default logo is back.' : 'The default background is back.',
      );
    } catch (error) {
      this.pictureError.set(errorMessage(error, SESSION_ENDED));
    } finally {
      this.busy.set(null);
    }
  }

  /** A success notice, gone after a few seconds as on the other screens. */
  private flash(message: WritableSignal<string>, text: string): void {
    message.set(text);
    setTimeout(() => message() === text && message.set(''), 6000);
  }
}
