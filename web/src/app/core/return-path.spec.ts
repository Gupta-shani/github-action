import { returnPath } from './return-path';

describe('returnPath', () => {
  it('allows a survey photo or plot page', () => {
    expect(returnPath('/survey/photos/12')).toBe('/survey/photos/12');
    expect(returnPath('/survey/plots/2/1000000000012')).toBe('/survey/plots/2/1000000000012');
  });

  it('refuses every other address', () => {
    for (const url of [
      null,
      undefined,
      '',
      '/',
      '//evil.example/survey/photos/1',
      'https://evil.example/survey/photos/1',
      '/survey/photos/1?x=1',
      '/survey/photos/1#a',
      '/survey/photos/abc',
      '/survey/photos/1/../../admin',
      '/survey/plots/1',
      '/admin/users',
      '/survey/photos/1\n',
      'javascript:alert(1)',
    ]) {
      expect(returnPath(url)).toBeNull();
    }
  });
});
