import { type Signal, computed, signal } from '@angular/core';

/** One thing to fix: the box it is about (its element id and its label) and what to change, both as English keys. */
export interface Problem {
  id: string;
  box: string;
  message: string;
}

/**
 * Plain on-screen validation: the problems are found as the person types; once Save is pressed each one shows under
 * its box and all of them in a list at the top, until they are fixed.
 */
export class FormProblems {
  readonly all: Signal<Problem[]>;
  /** The boxes whose problems show: all once Save was pressed, or only some (a button that checks part of the form). */
  private readonly showing = signal<'all' | readonly string[]>([]);
  readonly shown = computed(() => {
    const showing = this.showing();
    return showing === 'all' ? this.all() : this.all().filter((p) => showing.includes(p.id));
  });

  constructor(find: () => Problem[]) {
    this.all = computed(find);
  }

  /** The message under a box ('' when there is none to show). */
  at(id: string): string {
    return this.shown().find((problem) => problem.id === id)?.message ?? '';
  }

  /** Save was pressed (or a button that needs only some boxes): shows the problems; true when there are none. */
  check(only?: readonly string[]): boolean {
    this.showing.set(only ?? 'all');
    return this.shown().length === 0;
  }

  /** The form opened again: nothing shows until Save. */
  reset(): void {
    this.showing.set([]);
  }
}
