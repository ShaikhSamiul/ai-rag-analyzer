import { useState } from 'react';

/**
 * The last question's heading, turned into a box so it can be corrected and asked again.
 *
 * @param {Object} props
 * @param {string} props.text - The question as it was asked.
 * @param {Function} props.onAsk - Called with the corrected question.
 * @param {Function} props.onCancel - Leaves the question as it was.
 */
export default function QuestionEditor({ text, onAsk, onCancel }) {
  const [draft, setDraft] = useState(text);

  const submit = () => {
    if (draft.trim()) onAsk(draft.trim());
  };

  return (
    <form className="question-editor" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <textarea
        rows={2}
        aria-label="Edit your question"
        value={draft}
        autoFocus
        onFocus={(e) => e.target.setSelectionRange(text.length, text.length)}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            onCancel();
          }
        }}
      />
      <div className="question-editor-actions">
        <button type="submit" className="button" disabled={!draft.trim()}>Ask</button>
        <button type="button" className="text-button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
