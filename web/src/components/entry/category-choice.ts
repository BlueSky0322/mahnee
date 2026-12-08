import type { CategoryKind } from '@shared/categories';
import { recentCategoryIds } from '../../ledger/last-used';
import { change } from '../../ledger/ledger';
import { useCategories } from '../../ledger/useLedger';
import { newId } from '../../utils/id';
import type { NewCategory } from './CategoryPicker';
import { listedCategories, recentCategories } from './add-text';

/**
 * What the category picker offers for a kind, as Add and an entry's editor both show it: the
 * kind's top-level categories with what they hold, every listed one by its full name, the
 * recent ones (those picked lately on this device first, then the rest to fill the list), and
 * the ones actually picked lately, for a phone's Recent row
 */
export function useCategoryChoice(kind: CategoryKind | null, email: string | null) {
  const { categories, tree } = useCategories();
  const nodes = kind == null ? [] : tree?.listed[kind] ?? [];
  const listed = listedCategories(nodes);
  const recentIds = kind == null ? [] : recentCategoryIds(email, kind);
  const recent = kind == null ? [] : recentCategories(recentIds, nodes);
  const lately = recent.filter((c) => recentIds.includes(c.id));
  return { categories, nodes, listed, recent, lately };
}

/**
 * Makes a category named in the picker, saved at once through the ledger so it's listed
 * everywhere straight away (and kept to send offline); the caller then picks it by its id
 */
export function makeCategory(kind: CategoryKind, made: Omit<NewCategory, 'id'>): string {
  const id = newId();
  change({ op: 'addCategory', category: { id, name: made.name, kind, parentId: made.parentId } });
  return id;
}
