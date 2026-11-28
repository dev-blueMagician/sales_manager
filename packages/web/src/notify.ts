import { App, type FormInstance } from 'antd';
import { useState } from 'react';
import { ApiError, queryClient } from './api';

/** Shows API errors: field errors on the form, and the message at the top of the screen. */
export function useNotify() {
  const { message } = App.useApp();
  return {
    success: (text: string) => void message.success(text),
    error: (error: unknown, form?: FormInstance) => {
      if (error instanceof ApiError) {
        const fields = error.details?.fields;
        if (form && fields) {
          form.setFields(Object.entries(fields).map(([name, text]) => ({ name: name.split('.'), errors: [text] })));
        }
        void message.error(error.message);
      } else {
        void message.error(String(error));
      }
    },
  };
}

/** Runs a change: shows success or the error (on the form, if given), and reloads the data it affects. */
export function useAction() {
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  async function run(
    action: () => Promise<unknown>,
    options: { form?: FormInstance; success?: string; invalidate?: unknown[][]; onDone?: () => void } = {},
  ): Promise<boolean> {
    setBusy(true);
    try {
      await action();
      if (options.success) notify.success(options.success);
      await Promise.all((options.invalidate ?? []).map((queryKey) => queryClient.invalidateQueries({ queryKey })));
      options.onDone?.();
      return true;
    } catch (error) {
      notify.error(error, options.form);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, run };
}
