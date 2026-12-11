// Turns the typing in a query step into one "edit text" event per formulation:
// the text the step had when the user started, the final text, how many input
// events produced it (split by kind) and how long the user spent on it. A
// formulation ends when the text is used or the steps change (search, step
// removed or moved, text cleared, component destroyed), never on a pause, so a
// query typed in bursts is still one event. Pure module.

/**
 * Kind of an input event, from `InputEvent.inputType`
 * (https://w3c.github.io/input-events/#interface-InputEvent-Attributes).
 * @param {string | undefined} inputType
 * @returns {'insert' | 'delete' | 'paste' | 'other'}
 */
export function inputKind(inputType) {
  const type = String(inputType || '');
  if (type.startsWith('delete')) return 'delete';
  if (type === 'insertFromPaste' || type === 'insertFromPasteAsQuotation' || type === 'insertFromDrop' || type === 'insertFromYank') return 'paste';
  if (type.startsWith('insert')) return 'insert'; // typed text, new line, IME composition, autocorrect
  return 'other'; // undo/redo, formatting, unknown
}

/**
 * @param {object} options
 * @param {(edit: {step: number, from: string, text: string, keystrokes: number, inserts: number, deletes: number, pastes: number, editMs: number, timestamp: number}) => void} options.emit
 *   `from` is the text of the step before the first input event (empty when
 *   unknown), `keystrokes` all the input events, `inserts`/`deletes`/`pastes`
 *   those of each kind (undo and redo count only in `keystrokes`), `timestamp`
 *   the time of the first input event, `editMs` the time from the first to the last one
 */
export function createTextEditTracker({ emit, now = () => Date.now() }) {
  /** @type {Map<number, {from: string, text: string, keystrokes: number, inserts: number, deletes: number, pastes: number, startedAt: number, lastAt: number}>} */
  const pending = new Map();

  function flushStep(step) {
    const edit = pending.get(step);
    if (!edit) return;
    pending.delete(step);
    emit({
      step, from: edit.from, text: edit.text,
      keystrokes: edit.keystrokes, inserts: edit.inserts, deletes: edit.deletes, pastes: edit.pastes,
      editMs: edit.lastAt - edit.startedAt, timestamp: edit.startedAt
    });
  }

  return {
    /**
     * The user changed the text of a step (one input event: a character, a deletion, a paste).
     * `before` is the step text before this input: if VISIONE changed it since the last
     * input (a loaded template, a cleared query), the pending formulation is over.
     * `inputType` is the `InputEvent.inputType` of the input.
     */
    note(step, text, before, inputType) {
      const previous = pending.get(step);
      if (previous && before !== undefined && String(before ?? '') !== previous.text) flushStep(step);
      const at = now();
      const edit = pending.get(step)
        || { from: String(before ?? ''), text: '', keystrokes: 0, inserts: 0, deletes: 0, pastes: 0, startedAt: at, lastAt: at };
      edit.text = String(text ?? '');
      edit.keystrokes += 1;
      const kind = inputKind(inputType);
      if (kind === 'insert') edit.inserts += 1;
      else if (kind === 'delete') edit.deletes += 1;
      else if (kind === 'paste') edit.pastes += 1;
      edit.lastAt = at;
      pending.set(step, edit);
    },
    /** Emit the pending formulations, in step order (before a search, or before the steps are renumbered). */
    flushAll() {
      for (const step of [...pending.keys()].sort((a, b) => a - b)) flushStep(step);
    }
  };
}
