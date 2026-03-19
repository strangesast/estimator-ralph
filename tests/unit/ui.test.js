/**
 * Unit tests for ui.js — el(), pageHeader(), emptyState() helpers.
 */

import { describe, it, expect, vi } from 'vitest';
import { el, pageHeader, emptyState } from '../../src/ui.js';

describe('el() — DOM element creation', () => {
  it('creates element with correct tag name', () => {
    const div = el('div');
    expect(div.tagName).toBe('DIV');

    const span = el('span');
    expect(span.tagName).toBe('SPAN');

    const button = el('button');
    expect(button.tagName).toBe('BUTTON');
  });

  it('applies id attribute', () => {
    const div = el('div', { id: 'test-id' });
    expect(div.id).toBe('test-id');
  });

  it('applies className', () => {
    const div = el('div', { className: 'foo bar' });
    expect(div.className).toBe('foo bar');
  });

  it('applies data-* attributes', () => {
    const div = el('div', { 'data-value': '42', 'data-name': 'test' });
    expect(div.getAttribute('data-value')).toBe('42');
    expect(div.getAttribute('data-name')).toBe('test');
  });

  it('applies dataset object', () => {
    const div = el('div', { dataset: { value: '42', name: 'test' } });
    expect(div.dataset.value).toBe('42');
    expect(div.dataset.name).toBe('test');
  });

  it('appends text children', () => {
    const p = el('p', {}, 'Hello', ' ', 'World');
    expect(p.textContent).toBe('Hello World');
  });

  it('appends element children', () => {
    const child = el('span', {}, 'inner');
    const parent = el('div', {}, child);
    expect(parent.children.length).toBe(1);
    expect(parent.children[0].tagName).toBe('SPAN');
    expect(parent.children[0].textContent).toBe('inner');
  });

  it('appends mixed text and element children', () => {
    const span = el('span', {}, 'bold');
    const p = el('p', {}, 'Hello ', span, ' world');
    expect(p.childNodes.length).toBe(3);
    expect(p.textContent).toBe('Hello bold world');
  });

  it('attaches event listeners via on* attributes', () => {
    const handler = vi.fn();
    const btn = el('button', { onClick: handler }, 'Click me');
    btn.click();
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('applies style object', () => {
    const div = el('div', { style: { color: 'red', fontSize: '14px' } });
    expect(div.style.color).toBe('red');
    expect(div.style.fontSize).toBe('14px');
  });

  it('gracefully handles undefined/null children', () => {
    // undefined and null should not throw or create text nodes
    const div = el('div', {}, undefined, null, 'text');
    expect(div.textContent).toBe('text');
    // Only one text node should be a child
    expect(div.childNodes.length).toBe(1);
  });

  it('handles no children', () => {
    const div = el('div', {});
    expect(div.childNodes.length).toBe(0);
  });

  it('handles no attributes', () => {
    const div = el('div');
    expect(div.tagName).toBe('DIV');
    expect(div.childNodes.length).toBe(0);
  });

  it('applies arbitrary attributes', () => {
    const input = el('input', { type: 'text', placeholder: 'Enter value' });
    expect(input.getAttribute('type')).toBe('text');
    expect(input.getAttribute('placeholder')).toBe('Enter value');
  });
});

describe('pageHeader()', () => {
  it('creates header element with title and description', () => {
    const header = pageHeader('My Title', 'A description');

    expect(header.className).toBe('page-header');
    const h1 = header.querySelector('.page-header__title');
    expect(h1).toBeTruthy();
    expect(h1.textContent).toBe('My Title');

    const p = header.querySelector('.page-header__description');
    expect(p).toBeTruthy();
    expect(p.textContent).toBe('A description');
  });

  it('returns a div element', () => {
    const header = pageHeader('Title', 'Desc');
    expect(header.tagName).toBe('DIV');
  });
});

describe('emptyState()', () => {
  it('creates empty state element with message', () => {
    const state = emptyState('No items', 'Create your first item.');

    expect(state.className).toContain('empty-state');
    const title = state.querySelector('.empty-state__title');
    expect(title).toBeTruthy();
    expect(title.textContent).toBe('No items');

    const desc = state.querySelector('.empty-state__description');
    expect(desc).toBeTruthy();
    expect(desc.textContent).toBe('Create your first item.');
  });

  it('includes action button when provided', () => {
    const btn = el('button', { className: 'btn' }, 'Create');
    const state = emptyState('No items', 'Create your first item.', btn);

    const actionBtn = state.querySelector('.btn');
    expect(actionBtn).toBeTruthy();
    expect(actionBtn.textContent).toBe('Create');
  });

  it('works without action button', () => {
    const state = emptyState('Empty', 'Nothing here.');
    // Should have exactly title + description, no extra children
    expect(state.querySelector('.empty-state__title')).toBeTruthy();
    expect(state.querySelector('.empty-state__description')).toBeTruthy();
  });
});
