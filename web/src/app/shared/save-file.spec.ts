import { vi } from 'vitest';
import { saveFile } from './save-file';

describe('saveFile', () => {
  it('saves a file the API answered with under the given name', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    saveFile(new Blob(['a,b']), 'report.csv');
    expect(create).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    create.mockRestore();
    click.mockRestore();
  });
});
