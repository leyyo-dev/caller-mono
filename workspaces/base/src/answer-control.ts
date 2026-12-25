/** Wraps the answer control of a call (`HTTP_RESPONSE`), whatever object the server gives. */
export interface AnswerControls {
  /**
   * `control` with the members of `own` in front of its own. Everything else is the control itself:
   * the setters of a class instance (a `{ ...control }` loses those of its prototype), its class
   * (`instanceof`) and what the server writes on it later. Members are called, never `this`-bound to
   * the wrapper.
   */
  wrap<T extends object>(control: T, own: Partial<T>): T;
}

class AnswerControlsImpl implements AnswerControls {
  wrap<T extends object>(control: T, own: Partial<T>): T {
    return new Proxy(control, {
      get: (target, name): unknown => Reflect.get(Object.hasOwn(own, name) ? own : target, name),
      // On the control, not on the proxy as its receiver, so a setter of its class works too.
      set: (target, name, value): boolean => Reflect.set(target, name, value),
    });
  }
}

/** The wrapper of answer controls: `answerControls.wrap(control, { setCookie })`. */
export const answerControls: AnswerControls = new AnswerControlsImpl();
