import { describe, expect, test } from 'vitest';
import type { Category } from './api';
import {
  DEFAULT_CATEGORIES,
  OTHER_EXPENSE_ID,
  OTHER_INCOME_ID,
  otherOf,
  whyNotDelete,
} from './categories';

// Deleting a category moves what's in it to its kind's Other, which stays, and waits while
// it has subcategories. A kind keeps a listed category.

const idOf = (name: string) => DEFAULT_CATEGORIES.find((c) => c.name === name)!.id;
const defaults = () => DEFAULT_CATEGORIES.map((c) => ({ ...c }));
const sub = (id: string, parentId: string, archived = false): Category => ({
  id,
  name: 'Coffee',
  kind: 'expense',
  parentId,
  position: 0,
  archived,
});

describe('whyNotDelete', () => {
  test('a category with nothing under it can go', () => {
    expect(whyNotDelete(defaults(), idOf('Food'))).toBeNull();
    expect(whyNotDelete(defaults(), idOf('Salary'))).toBeNull();
  });

  test('the Others stay, whatever they are called now', () => {
    const renamed = defaults().map((c) => (c.id === OTHER_EXPENSE_ID ? { ...c, name: 'Misc' } : c));
    expect(whyNotDelete(renamed, OTHER_EXPENSE_ID)).toBe(
      "Misc is where a deleted category's entries go, so it stays",
    );
    expect(whyNotDelete(defaults(), OTHER_INCOME_ID)).toBe(
      "Other income is where a deleted category's entries go, so it stays",
    );
  });

  test('one with subcategories waits, archived ones too', () => {
    const food = idOf('Food');
    expect(whyNotDelete([...defaults(), sub('s1', food, true)], food)).toBe(
      'Food has subcategories. Delete or move them first.',
    );
    // The subcategory itself can go
    expect(whyNotDelete([...defaults(), sub('s1', food)], 's1')).toBeNull();
  });

  test("a kind's last listed category stays, an archived one can still go", () => {
    const salary = idOf('Salary');
    const lone = defaults().map((c) => (c.id === OTHER_INCOME_ID ? { ...c, archived: true } : c));
    expect(whyNotDelete(lone, salary)).toBe('Salary is your last income category');
    const archived = lone.map((c) => (c.id === salary ? { ...c, archived: true } : c));
    expect(whyNotDelete(archived, salary)).toBeNull();
  });

  test('one that is not there says so', () => {
    expect(whyNotDelete(defaults(), 'nope')).toBe('Category not found');
  });

  test('each kind has its own Other', () => {
    expect(otherOf('expense')).toBe(OTHER_EXPENSE_ID);
    expect(otherOf('income')).toBe(OTHER_INCOME_ID);
  });
});
