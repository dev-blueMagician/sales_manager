import { App, type FormInstance } from 'antd';
import { ApiError } from './api';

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
