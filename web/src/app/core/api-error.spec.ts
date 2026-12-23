import { HttpErrorResponse } from '@angular/common/http';
import { apiErrorMessage, errorMessage } from './api-error';

const failure = (status: number, message?: unknown) =>
  new HttpErrorResponse({ status, error: message === undefined ? null : { message } });

describe('errorMessage', () => {
  it('uses the wording of the form for 401, because only the form knows what it means there', () => {
    expect(errorMessage(failure(401, 'Unauthorized'), 'Your session has ended.')).toBe(
      'Your session has ended.',
    );
  });

  it('shows the reason the API gives for a refusal', () => {
    for (const status of [400, 403, 404, 409, 429, 503]) {
      expect(errorMessage(failure(status, 'Field not found'), '')).toBe('Field not found');
    }
  });

  it('joins the list of problems the API finds in a form', () => {
    expect(errorMessage(failure(400, ['code is required', 'value is too long']), '')).toBe(
      'code is required. value is too long',
    );
  });

  it('has its own words when the API gives no reason', () => {
    expect(errorMessage(failure(403), '')).toBe('The request was refused.');
  });

  it('does not show technical details of an unexpected failure', () => {
    expect(errorMessage(failure(500, 'stack trace'), '')).toBe('Something went wrong. Try again.');
    expect(errorMessage(new Error('network'), '')).toBe('Something went wrong. Try again.');
  });

  it('says the server cannot be reached when the API itself did not answer', () => {
    const down = 'The server cannot be reached right now. Try again in a moment.';
    expect(errorMessage(failure(0), '')).toBe(down);
    expect(errorMessage(failure(502), '')).toBe(down);
    expect(errorMessage(failure(504), '')).toBe(down);
    // The dev proxy answers 500 with a plain-text body while the API restarts.
    expect(
      errorMessage(
        new HttpErrorResponse({ status: 500, error: 'Error occurred while proxying' }),
        '',
      ),
    ).toBe(down);
  });

  it('reads the API words out of a refused file download', async () => {
    const blob = new Blob([
      JSON.stringify({ message: 'Too many files: choose a scheme or a file first' }),
    ]);
    const error = new HttpErrorResponse({ error: blob, status: 400 });
    expect(await apiErrorMessage(error, '')).toBe(
      'Too many files: choose a scheme or a file first',
    );
    const garbled = new HttpErrorResponse({ error: new Blob(['<html>']), status: 403 });
    expect(await apiErrorMessage(garbled, '')).toBe('The request was refused.');
    expect(await apiErrorMessage(failure(404, 'Photo not found'), '')).toBe('Photo not found');
  });
});
