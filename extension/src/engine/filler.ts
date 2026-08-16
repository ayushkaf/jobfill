import { matchOption } from '../shared/matcher';
import type { QuestionBlock } from '../shared/types';

/**
 * React tracks the last value it wrote on the DOM node (`_valueTracker`) and
 * ignores `input` events whose value equals it. Assigning `el.value = x`
 * directly updates the node but leaves the tracker stale, so React reverts the
 * field on its next render and the fill silently disappears.
 *
 * Calling the *prototype's* native setter bypasses React's own value property,
 * after which dispatching a bubbling `input` event makes React read the new
 * value and update its state for real.
 */
function setNativeValue(el: HTMLElement, value: string): void {
  const prototype =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;

  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;

  if (setter) setter.call(el, value);
  else (el as HTMLInputElement).value = value;

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function setNativeChecked(el: HTMLInputElement, checked: boolean): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set;

  if (setter) setter.call(el, checked);
  else el.checked = checked;

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function labelOf(input: HTMLInputElement): string {
  const doc = input.ownerDocument;
  const id = input.getAttribute('id');
  if (id) {
    const escape = doc.defaultView?.CSS?.escape ?? ((s: string) => s.replace(/[^\w-]/g, '\\$&'));
    const label = doc.querySelector(`label[for="${escape(id)}"]`);
    if (label?.textContent) return label.textContent.replace(/\s+/g, ' ').trim();
  }
  const wrapping = input.closest('label');
  if (wrapping?.textContent) return wrapping.textContent.replace(/\s+/g, ' ').trim();
  return input.getAttribute('aria-label')?.trim() || input.value;
}

export type FillResult = { ok: true; applied: string } | { ok: false; reason: string };

/**
 * Apply an answer to a question block.
 *
 * For anything with a fixed option set the answer must resolve to an option
 * that genuinely exists; if it does not, this reports failure rather than
 * guessing, and the question falls through to the human.
 */
export function fillBlock(block: QuestionBlock, answer: string): FillResult {
  const value = answer.trim();
  if (!value) return { ok: false, reason: 'Empty answer.' };

  switch (block.kind) {
    case 'text':
    case 'textarea': {
      const control = block.controls[0];
      if (!control) return { ok: false, reason: 'No input found.' };
      setNativeValue(control, value);
      return { ok: true, applied: value };
    }

    case 'select': {
      const select = block.controls[0] as HTMLSelectElement | undefined;
      if (!select) return { ok: false, reason: 'No select found.' };

      const optionTexts = Array.from(select.options).map((o) =>
        (o.text ?? '').replace(/\s+/g, ' ').trim(),
      );
      const wanted = matchOption(value, optionTexts);
      if (!wanted) return { ok: false, reason: `"${value}" is not one of the options.` };

      const option = Array.from(select.options).find(
        (o) => (o.text ?? '').replace(/\s+/g, ' ').trim() === wanted,
      );
      if (!option) return { ok: false, reason: 'Option vanished.' };

      setNativeValue(select, option.value);
      return { ok: true, applied: wanted };
    }

    case 'radio':
    case 'checkbox': {
      const inputs = block.controls as HTMLInputElement[];
      if (inputs.length === 0) return { ok: false, reason: 'No options found.' };

      // A lone checkbox is a yes/no consent toggle, not a choice list.
      if (block.kind === 'checkbox' && inputs.length === 1) {
        const only = inputs[0];
        if (!only) return { ok: false, reason: 'No checkbox found.' };
        const yes = /^(yes|true|y|agree|i agree|accept|checked)$/i.test(value);
        const no = /^(no|false|n|decline)$/i.test(value);
        if (!yes && !no) return { ok: false, reason: `"${value}" is not yes or no.` };
        setNativeChecked(only, yes);
        return { ok: true, applied: yes ? 'checked' : 'unchecked' };
      }

      const labels = inputs.map(labelOf);
      const wanted = matchOption(value, labels);
      if (!wanted) return { ok: false, reason: `"${value}" is not one of the options.` };

      const index = labels.indexOf(wanted);
      const target = inputs[index];
      if (!target) return { ok: false, reason: 'Option vanished.' };

      // Click so any React onChange handler bound to the label runs too.
      setNativeChecked(target, true);
      return { ok: true, applied: wanted };
    }

    default:
      return { ok: false, reason: 'Unsupported question type.' };
  }
}

/** Read what is currently in a block, so already-answered questions are left alone. */
export function currentValue(block: QuestionBlock): string {
  switch (block.kind) {
    case 'text':
    case 'textarea':
      return (block.controls[0] as HTMLInputElement | undefined)?.value?.trim() ?? '';
    case 'select': {
      const select = block.controls[0] as HTMLSelectElement | undefined;
      if (!select) return '';
      const option = select.selectedOptions[0];
      return option && option.value !== '' ? option.text.trim() : '';
    }
    case 'radio':
    case 'checkbox': {
      const checked = (block.controls as HTMLInputElement[]).filter((i) => i.checked);
      return checked.map(labelOf).join(', ');
    }
    default:
      return '';
  }
}

export { setNativeValue, setNativeChecked };
