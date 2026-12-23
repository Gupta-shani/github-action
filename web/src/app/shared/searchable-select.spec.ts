import { searchableSelects } from './searchable-select';

describe('searchableSelects', () => {
  let host: HTMLElement;
  let select: HTMLSelectElement;
  let changes: number;

  beforeAll(() => searchableSelects());

  beforeEach(() => {
    host = document.createElement('div');
    host.innerHTML = `
      <select id="s">
        <option value="">Select a resource</option>
        <option value="1">Actions (action_admin)</option>
        <option value="2">Resource Action Mapping (resource_action_mapping_admin)</option>
        <option value="3" disabled>Roles (role_admin)</option>
      </select>`;
    document.body.append(host);
    select = host.querySelector('select')!;
    changes = 0;
    select.addEventListener('change', () => changes++);
  });

  afterEach(() => {
    press('Escape');
    host.remove();
  });

  const panel = () => document.querySelector<HTMLElement>('.select-search');
  const items = () =>
    [...document.querySelectorAll('.select-search li')].map((li) => li.textContent);
  const search = () => document.querySelector<HTMLInputElement>('.select-search input')!;
  const press = (key: string) =>
    (document.activeElement ?? document.body).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  const open = () =>
    select.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
    );
  const type = (text: string) => {
    search().value = text;
    search().dispatchEvent(new Event('input'));
  };

  it('opens a list with a search box in place of the browser list, with every option', () => {
    const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    select.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(items()).toHaveLength(4);
    expect(document.activeElement).toBe(search());
  });

  it('narrows the list to what the search text is part of, and says when nothing matches', () => {
    open();
    type('MAPPING');
    expect(items()).toEqual(['Resource Action Mapping (resource_action_mapping_admin)']);
    type('zzz');
    expect(items()).toEqual(['Nothing matches.']);
  });

  it('sets the value and fires input and change once when an option is clicked', () => {
    open();
    const inputs: string[] = [];
    select.addEventListener('input', () => inputs.push(select.value));
    document.querySelector<HTMLElement>('.select-search li:nth-child(2)')!.click();
    expect(select.value).toBe('1');
    expect(changes).toBe(1);
    expect(inputs).toEqual(['1']);
    expect(panel()).toBeNull();
  });

  it('highlights the option under the pointer, one at a time', () => {
    open();
    const item = (n: number) =>
      document.querySelector<HTMLElement>(`.select-search li:nth-child(${n})`)!;
    expect(item(1).classList.contains('active')).toBe(true);
    item(3).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(item(3).classList.contains('active')).toBe(true);
    expect(document.querySelectorAll('.select-search li.active')).toHaveLength(1);
    press('Enter');
    expect(select.value).toBe('2');
  });

  it('can be used from the keyboard: arrows to move, Enter to pick, Escape to leave', () => {
    select.focus();
    press('ArrowDown');
    expect(panel()).not.toBeNull();
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(select.value).toBe('2');
    expect(changes).toBe(1);

    press('Enter');
    expect(panel()).not.toBeNull();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    search().dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(panel()).toBeNull();
    expect(select.value).toBe('2');
    expect(changes).toBe(1);
  });

  it('does not fire change when the same option is picked again, or a disabled one', () => {
    open();
    document.querySelector<HTMLElement>('.select-search li:nth-child(1)')!.click();
    expect(changes).toBe(0);
    open();
    document.querySelector<HTMLElement>('.select-search li:nth-child(4)')!.click();
    expect(select.value).toBe('');
    expect(changes).toBe(0);
    expect(panel()).not.toBeNull();
  });

  it('leaves a disabled select and a list box alone', () => {
    select.disabled = true;
    open();
    expect(panel()).toBeNull();
    select.disabled = false;
    select.multiple = true;
    open();
    expect(panel()).toBeNull();
  });

  it('opens inside the dialog the select is in, so the dialog does not block it', () => {
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    host.append(dialog);
    const inner = select.cloneNode(true) as HTMLSelectElement;
    dialog.append(inner);
    inner.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }),
    );
    expect(dialog.querySelector('.select-search')).not.toBeNull();
  });

  it('closes when the page is clicked elsewhere', () => {
    open();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(panel()).toBeNull();
  });
});
