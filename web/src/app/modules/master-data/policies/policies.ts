import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { errorMessage } from '../../../core/api-error';
import { t } from '../../../core/i18n';
import { columnList, columns } from '../column-list';
import { AuthService } from '../../../core/services/auth.service';
import { Pager } from '../../../shared/components/pager';
import { ServerPaging } from '../../../shared/paging';
import {
  PoliciesService,
  type Policy,
  type PolicyOptions,
  type PolicyVersion,
} from '../services/policies.service';
import {
  type AttributeType,
  OPERATORS,
  type Rule,
  type RuleCondition,
  attributeName,
  columnType,
  toCondition,
  toRule,
} from './policy-rule';
import { DialogClose } from '../../../shared/components/dialog-close';
import { ListState } from '../../../shared/components/list-state';

const SESSION_ENDED = 'Your session has ended. Sign in again.';
const EMPTY_RULE: Rule = { mode: 'all', conditions: [] };

/**
 * Policies: rules on top of the roles that can only take access away. A policy is aimed at a permission, a role, a
 * user or a place for good; its rule lives in versions. A saved version is in force at once, and a policy with no
 * active version refuses nothing.
 */
import { PageHead } from '../../../shared/components/page-head';

@Component({
  selector: 'app-policies',
  imports: [PageHead, ListState, ReactiveFormsModule, DialogClose, Pager],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './policies.html',
})
export class Policies {
  protected readonly t = t;
  protected readonly operators = OPERATORS;
  protected readonly attributeName = attributeName;
  private readonly api = inject(PoliciesService);
  private readonly auth = inject(AuthService);
  private readonly builder = inject(NonNullableFormBuilder);
  private readonly newDialog = viewChild.required<ElementRef<HTMLDialogElement>>('newDialog');
  private readonly switchOffDialog =
    viewChild.required<ElementRef<HTMLDialogElement>>('switchOffDialog');

  protected readonly canCreate = computed(() => this.auth.can('policy_admin.CREATE'));
  protected readonly canSwitchOff = computed(() => this.auth.can('policy_admin.UPDATE'));

  /** The page of the list on view; null until it has arrived. */
  protected readonly policies = signal<Policy[] | null>(null);
  protected readonly paging = new ServerPaging(() => void this.load());
  protected readonly options = signal<PolicyOptions>({
    attributes: [],
    permissions: [],
    roles: [],
    users: [],
    nodes: [],
  });
  /** The policy open on the right. It stays open when the list shows another page or search. */
  protected readonly selected = signal<Policy | null>(null);
  protected readonly error = signal('');
  protected readonly ruleError = signal('');
  protected readonly dialogError = signal('');
  protected readonly message = signal('');
  protected readonly busy = signal(false);
  /** The version the person is asked to switch off. */
  protected readonly switchingOff = signal<PolicyVersion | null>(null);

  /** The rule being written. It starts from the version that was opened. */
  protected readonly rule = signal<Rule>(EMPTY_RULE);
  /** A stored rule the screen cannot show as lines, as text. */
  protected readonly nested = signal('');
  protected readonly version = this.builder.group({
    maskColumns: ['', columnList],
    maxRows: ['', Validators.pattern(/^[1-9]\d{0,5}$/)],
    reason: ['', [Validators.required, Validators.pattern(/\S.*\S.*\S/)]],
  });
  protected readonly reason = this.builder.control('', [
    Validators.required,
    Validators.pattern(/\S.*\S.*\S/),
  ]);
  protected readonly form = this.builder.group({
    code: ['', [Validators.required, Validators.pattern(/^[A-Z][A-Z0-9_]{1,49}$/)]],
    name: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(200)]],
    description: ['', Validators.maxLength(500)],
    effect: ['DENY' as 'DENY' | 'REQUIRE'],
    permission: [''],
    roleId: [''],
    userId: [''],
    nodeCd: [''],
  });

  /** What a rule of the selected policy may look at: the fixed attributes, and the columns its resource declares. */
  protected readonly attributes = computed(() => {
    const { attributes, permissions } = this.options();
    const record =
      permissions.find((permission) => permission.code === this.selected()?.permission)
        ?.attributes ?? [];
    return [
      ...attributes,
      ...record.map((column) => ({ key: `resource.${column}`, type: columnType(column) })),
    ];
  });
  /** The rule in words, so that the person reads what the rule says before saving it. */
  protected readonly sentence = computed(() => {
    const { mode, conditions } = this.rule();
    const parts = conditions.map(
      (line) =>
        `${t.any(attributeName(line.attr))} ${t.any(this.operatorName(line.op))} ${
          line.kind === 'ref'
            ? t.any(attributeName(line.ref))
            : this.typeOf(line.attr) === 'boolean'
              ? line.value === 'true'
                ? t('yes')
                : t('no')
              : this.typeOf(line.attr) === 'text' && line.value
                ? `"${line.value}"`
                : line.value || '…'
        }`,
    );
    return parts.join(mode === 'all' ? ` ${t('AND')} ` : ` ${t('OR')} `) || '…';
  });

  constructor() {
    void this.load();
    void this.api
      .options()
      .then((options) => this.options.set(options))
      .catch((error: unknown) => this.error.set(errorMessage(error, SESSION_ENDED)));
  }

  protected typeOf(attr: string): AttributeType {
    return this.attributes().find((attribute) => attribute.key === attr)?.type ?? 'text';
  }

  /** A policy counts only while one of its versions is active. */
  protected inForce(policy: Policy): boolean {
    return policy.versions.some((version) => version.status === 'ACTIVE');
  }

  protected select(policy: Policy): void {
    this.selected.set(policy);
    this.message.set('');
    this.openVersion(policy.versions[0]);
  }

  /** Puts a version into the builder, to read it or to start a new version from it. */
  protected openVersion(version: PolicyVersion | undefined): void {
    const rule = version ? toRule(version.condition) : EMPTY_RULE;
    this.rule.set(rule ?? EMPTY_RULE);
    this.nested.set(version && !rule ? JSON.stringify(version.condition, null, 2) : '');
    this.version.reset({
      maskColumns: version?.obligations.mask_columns?.join(', ') ?? '',
      maxRows: version?.obligations.max_rows ? String(version.obligations.max_rows) : '',
      reason: '',
    });
    this.ruleError.set('');
  }

  protected setMode(mode: string): void {
    this.rule.update((rule) => ({ ...rule, mode: mode === 'any' ? 'any' : 'all' }));
  }

  protected addCondition(): void {
    this.changeConditions((lines) => [
      ...lines,
      { attr: 'env.trusted_network', op: 'eq', kind: 'value', value: 'false', ref: '' },
    ]);
  }

  protected removeCondition(index: number): void {
    this.changeConditions((lines) => lines.filter((_, i) => i !== index));
  }

  protected changeCondition(index: number, change: Partial<RuleCondition>): void {
    this.changeConditions((lines) =>
      lines.map((line, i) => {
        if (i !== index) {
          return line;
        }
        const next = { ...line, ...change };
        // A yes/no attribute always has a value; another kind of attribute starts empty.
        if (change.attr) {
          next.value = this.typeOf(change.attr) === 'boolean' ? 'false' : '';
        }
        if (change.kind === 'ref' && !next.ref) {
          next.ref = this.attributes().find((attribute) => attribute.key !== next.attr)?.key ?? '';
        }
        return next;
      }),
    );
  }

  protected async saveVersion(): Promise<void> {
    const policy = this.selected();
    const built = toCondition(this.rule(), (attr) => this.typeOf(attr));
    if ('error' in built) {
      this.ruleError.set(t.any(built.error).replace('{0}', t.any(attributeName(built.attr ?? ''))));
      return;
    }
    if (this.version.invalid || !policy) {
      this.version.markAllAsTouched();
      return;
    }
    const { maskColumns, maxRows, reason } = this.version.getRawValue();
    await this.run(
      () =>
        this.api.addVersion(policy.id, {
          condition: built.condition,
          maskColumns: columns(maskColumns),
          ...(maxRows ? { maxRows: Number(maxRows) } : {}),
          reason: reason.trim(),
        }),
      this.ruleError,
      'The version is now in force. The one before it is retired.',
    );
  }

  protected openNew(): void {
    this.form.reset();
    this.dialogError.set('');
    this.newDialog().nativeElement.showModal();
  }

  protected upperCaseCode(): void {
    const { code } = this.form.controls;
    code.setValue(code.value.toUpperCase());
  }

  protected async create(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { permission, roleId, userId, nodeCd, ...rest } = this.form.getRawValue();
    if (!permission && !roleId && !userId && !nodeCd) {
      this.dialogError.set(
        'Choose at least a permission, a role, a user or a place. A rule for everyone and everything can lock every user out',
      );
      return;
    }
    const created = await this.run(
      () =>
        this.api.create({
          ...rest,
          ...(permission ? { permission } : {}),
          ...(roleId ? { roleId: Number(roleId) } : {}),
          ...(userId ? { userId: Number(userId) } : {}),
          ...(nodeCd ? { nodeCd: Number(nodeCd) } : {}),
        }),
      this.dialogError,
      'The policy is created. It refuses nothing yet: write its rule and save it.',
    );
    if (created) {
      await this.reselect(created.id);
      this.openVersion(undefined);
    }
  }

  protected ask(version: PolicyVersion): void {
    this.switchingOff.set(version);
    this.reason.reset();
    this.dialogError.set('');
    this.switchOffDialog().nativeElement.showModal();
  }

  protected async switchOff(): Promise<void> {
    const version = this.switchingOff();
    if (!version) {
      return;
    }
    if (this.reason.invalid) {
      this.reason.markAsTouched();
      return;
    }
    await this.run(
      () => this.api.retire(version.id, this.reason.value.trim()),
      this.dialogError,
      'The policy is switched off. It refuses nothing until a new version is saved.',
    );
  }

  protected close(): void {
    this.newDialog().nativeElement.close();
    this.switchOffDialog().nativeElement.close();
  }

  private operatorName(op: string): string {
    return OPERATORS.find(([code]) => code === op)?.[1] ?? op;
  }

  private changeConditions(change: (lines: RuleCondition[]) => RuleCondition[]): void {
    this.rule.update((rule) => ({ ...rule, conditions: change(rule.conditions) }));
    this.ruleError.set('');
  }

  /** A page of the list; only the answer of the latest load is shown. The first policy opens when none is open yet. */
  private async load(): Promise<void> {
    const call = this.paging.begin();
    try {
      const { rows, total } = await this.api.list(this.paging.query());
      if (!this.paging.latest(call) || this.paging.settle(total)) {
        return;
      }
      this.policies.set(rows);
      this.error.set('');
      const open = this.selected();
      const fresh = open && rows.find((policy) => policy.id === open.id);
      if (fresh) {
        this.selected.set(fresh);
      } else if (!open && rows[0]) {
        this.select(rows[0]);
      }
    } catch (error) {
      if (this.paging.latest(call)) {
        this.error.set(errorMessage(error, SESSION_ENDED));
      }
    }
  }

  /** The open policy as it is now, also when it is not on the page on view. */
  private async reselect(id: number): Promise<void> {
    const onPage = this.policies()?.find((policy) => policy.id === id);
    const policy = onPage ?? (await this.api.list({ q: '', limit: 1, offset: 0, id })).rows[0];
    this.selected.set(policy ?? null);
  }

  /** Runs one change, closes the dialogs and reloads. A refusal goes to `problem`, next to where the person is working. */
  private async run<T>(
    work: () => Promise<T>,
    problem: { set(value: string): void },
    done: string,
  ): Promise<T | undefined> {
    if (this.busy()) {
      return undefined;
    }
    this.busy.set(true);
    problem.set('');
    try {
      const result = await work();
      this.close();
      await this.load();
      const open = this.selected();
      if (open) {
        await this.reselect(open.id);
      }
      this.version.controls.reason.reset();
      this.message.set(done);
      return result;
    } catch (error) {
      problem.set(errorMessage(error, SESSION_ENDED));
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }
}
