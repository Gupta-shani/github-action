import { revealAlerts } from './reveal-alerts';

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));
/** The observer runs after this test asks for a frame, and asks for its own: wait for both. */
const frame = async () => {
  await nextFrame();
  await nextFrame();
};

describe('revealAlerts', () => {
  let scrolled: Element[];
  const real = Element.prototype.scrollIntoView;

  beforeAll(() => revealAlerts());
  beforeEach(() => {
    scrolled = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this);
    };
  });
  afterEach(() => {
    Element.prototype.scrollIntoView = real;
    document.body.replaceChildren();
  });

  it('scrolls to an error message that appears', async () => {
    const page = document.createElement('div');
    page.innerHTML = '<p role="alert">Something went wrong. Try again.</p>';
    document.body.append(page);
    await frame();
    expect(scrolled).toEqual([page.firstElementChild]);
  });

  it('scrolls again when the message already shown changes its words', async () => {
    const alert = document.createElement('p');
    alert.setAttribute('role', 'alert');
    alert.append('First problem');
    document.body.append(alert);
    await frame();
    scrolled = [];
    alert.firstChild!.nodeValue = 'Second problem';
    await frame();
    expect(scrolled).toEqual([alert]);
  });

  it('leaves the page alone for an empty alert and for other changes', async () => {
    document.body.innerHTML = '<p role="alert"></p><p>Saved.</p>';
    await frame();
    expect(scrolled).toEqual([]);
  });
});
