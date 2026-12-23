import { clearCookie, readCookie, writeCookie } from './cookie';

describe('cookie', () => {
  afterEach(() => clearCookie('p_t'));

  it('is null until something is stored', () => {
    expect(readCookie('p_t')).toBeNull();
  });

  it('keeps a value, special characters included, and gives it back unchanged', () => {
    writeCookie('p_t', '{"name":"हिंदी; a=b"}');
    expect(readCookie('p_t')).toBe('{"name":"हिंदी; a=b"}');
  });

  it('stores the value encoded, so it cannot be read at a glance', () => {
    writeCookie('p_t', 'dark');
    expect(document.cookie).toContain('p_t=ZGFyaw');
    expect(document.cookie).not.toContain('dark');
  });

  it('is null when what is stored cannot be decoded', () => {
    document.cookie = 'p_t=%%%; Path=/';
    expect(readCookie('p_t')).toBeNull();
  });

  it('does not confuse a name with a longer name that starts the same', () => {
    writeCookie('p_t', 'short');
    writeCookie('p_t2', 'long');
    expect(readCookie('p_t')).toBe('short');
    clearCookie('p_t2');
  });

  it('does not store a value too large for one cookie', () => {
    writeCookie('p_t', 'x'.repeat(5000));
    expect(readCookie('p_t')).toBeNull();
  });

  it('forgets a value that is cleared', () => {
    writeCookie('p_t', '1');
    clearCookie('p_t');
    expect(readCookie('p_t')).toBeNull();
  });
});
