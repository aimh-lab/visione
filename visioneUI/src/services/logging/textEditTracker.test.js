import { describe, it, expect } from 'vitest';
import { createTextEditTracker, inputKind } from './textEditTracker.js';

function setup() {
  const edits = [];
  let time = 1000;
  const tracker = createTextEditTracker({ emit: (e) => edits.push(e), now: () => time });
  return { edits, tracker, advance: (ms) => { time += ms; } };
}

describe('textEditTracker', () => {
  it('emits one event per formulation, with keystrokes and edit time, only when flushed', () => {
    const t = setup();
    t.tracker.note(0, 'a');
    t.advance(100); t.tracker.note(0, 'a d');
    t.advance(200); t.tracker.note(0, 'a dog');
    expect(t.edits).toHaveLength(0);
    t.tracker.flushAll();
    expect(t.edits).toEqual([{
      step: 0, from: '', text: 'a dog', keystrokes: 3, inserts: 0, deletes: 0, pastes: 0, editMs: 300, timestamp: 1000
    }]);
  });

  it('keeps typing after a long pause in the same formulation', () => {
    const t = setup();
    t.tracker.note(0, 'a man', '');
    t.advance(8000); t.tracker.note(0, 'a man drinking', 'a man');
    t.tracker.flushAll();
    expect(t.edits.map((e) => [e.text, e.keystrokes, e.editMs])).toEqual([['a man drinking', 2, 8000]]);
  });

  it('tracks steps independently and flushes them in step order, once', () => {
    const t = setup();
    t.tracker.note(1, 'a cat');
    t.advance(50); t.tracker.note(0, 'a dog');
    t.tracker.flushAll();
    t.tracker.flushAll();
    expect(t.edits.map((e) => [e.step, e.text])).toEqual([[0, 'a dog'], [1, 'a cat']]);
  });

  it('ends the formulation when VISIONE changed the text in between', () => {
    const t = setup();
    t.tracker.note(0, 'ab', 'a');
    t.advance(5000);
    t.tracker.note(0, 'x', ''); // the step was cleared, then the user typed again
    t.tracker.flushAll();
    expect(t.edits.map((e) => [e.text, e.keystrokes, e.timestamp])).toEqual([['ab', 1, 1000], ['x', 1, 6000]]);
  });

  it('counts the input events by kind; undo and redo only in the total', () => {
    const t = setup();
    t.tracker.note(0, 'a', '', 'insertText');
    t.tracker.note(0, 'ab', 'a', 'insertText');
    t.tracker.note(0, 'a', 'ab', 'deleteContentBackward');
    t.tracker.note(0, 'a soccer field', 'a', 'insertFromPaste');
    t.tracker.note(0, 'a', 'a soccer field', 'historyUndo');
    t.tracker.flushAll();
    expect(t.edits[0]).toMatchObject({ text: 'a', keystrokes: 5, inserts: 2, deletes: 1, pastes: 1 });
  });

  it('records the text the step had when the formulation started', () => {
    const t = setup();
    t.tracker.note(0, 'a soccer field ', 'a soccer field', 'insertText');
    t.tracker.note(0, 'a soccer field a', 'a soccer field ', 'insertText');
    t.tracker.flushAll();
    t.tracker.note(0, 'a soccer field at', 'a soccer field a', 'insertText');
    t.tracker.flushAll();
    expect(t.edits.map((e) => [e.from, e.text])).toEqual([
      ['a soccer field', 'a soccer field a'],
      ['a soccer field a', 'a soccer field at']
    ]);
  });

  it('classifies the input types', () => {
    expect(['insertText', 'insertLineBreak', 'insertCompositionText', 'insertReplacementText'].map(inputKind)).toEqual(['insert', 'insert', 'insert', 'insert']);
    expect(['deleteContentBackward', 'deleteWordBackward', 'deleteByCut'].map(inputKind)).toEqual(['delete', 'delete', 'delete']);
    expect(['insertFromPaste', 'insertFromDrop'].map(inputKind)).toEqual(['paste', 'paste']);
    expect(['historyUndo', undefined].map(inputKind)).toEqual(['other', 'other']);
  });
});
