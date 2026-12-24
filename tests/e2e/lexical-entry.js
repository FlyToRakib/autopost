// The editor Facebook's own post box is built on.
import { createEditor, $getRoot } from 'lexical';
import { registerPlainText } from '@lexical/plain-text';
window.makeEditor = (el, onText) => {
  const editor = createEditor({ namespace: 'post', onError: (e) => { throw e; } });
  editor.setRootElement(el);
  registerPlainText(editor);
  el.setAttribute('data-lexical-editor', 'true');
  editor.registerUpdateListener(({ editorState }) => editorState.read(() => onText($getRoot().getTextContent())));
  window.editor = editor;
};
