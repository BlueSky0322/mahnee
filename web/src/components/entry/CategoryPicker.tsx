import { CheckIcon, ForwardIcon, PlusIcon, SearchIcon } from '../ui/icons';
import type { KeyboardEvent } from 'react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Category, PayeeCategory } from '@shared/api';
import type { CategoryKind } from '@shared/categories';
import { MAX_CATEGORIES, MAX_CATEGORY_NAME, whyNotUnder } from '@shared/categories';
import { api } from '../../api';
import { useBackDismiss } from '../../hooks/useBackDismiss';
import { blurOnDrag } from '../../hooks/useKeyboardSettle';
import type { CategoryNode } from '../../ledger/category-tree';
import { categoryColour } from '../../utils/category-colour';
import BackButton from '../ui/BackButton';
import Key from '../ui/Key';
import type { NamedCategory } from './add-text';
import { listedCategories, payeeHint } from './add-text';
import classes from './AddEntry.module.css';

// Picking the category for Add, or making a new one as it's typed (R-Add-Pick,
// R-Desk-Add-Pick): a search that finds the kind's listed categories by name, and, when
// what's typed isn't one, ways to make it: under the category the payee was last filed in
// ("Tealive was in Food"), as its own category, or under another one picked. With nothing
// typed it lists the recent ones, then the rest; on a phone the recent ones stay under what's
// typed. On a phone it's a sheet over the entry, with Entry to go back (R-Add-Pick); on a
// computer the For row itself takes the typing, and the choices open in a list under the
// fields, what Enter takes marked with its key (R-Desk-Add-Pick).
//
// A phone's sheet browses instead, in two lists side by side under the search, each
// scrolling on its own and neither moving as the other changes. On the left every top-level
// category of the kind, the one shown highlighted, and New category at the foot; on the right
// what the highlighted one holds: each subcategory (the one chosen checked) and New
// subcategory. Tapping one with nothing under it picks it; tapping one with subcategories
// shows them on the right, and tapping it again picks it. With nothing under the highlighted
// one, the right list isn't there and the left one takes the width.
// The categories picked lately sit in one short row above. Search swaps both lists for one
// list of what's found. New category and New subcategory name it in a full-width field on the
// right, saying in full why a name or a place can't be had; Back closes that field first.

/** Where a list holds `row` within sight, centred if it was out of it */
function holdInSight(list: HTMLElement | null, row: Element | null | undefined) {
  if (list == null || !(row instanceof HTMLElement)) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top >= list.scrollTop && bottom <= list.scrollTop + list.clientHeight) return;
  list.scrollTop = Math.max(0, top - (list.clientHeight - row.offsetHeight) / 2);
}

export interface NewCategory {
  id: string;
  name: string;
  parentId: string | null;
}

interface CategoryPickerProps {
  kind: CategoryKind;
  categories: readonly Category[];
  nodes: readonly CategoryNode[];
  recent: readonly NamedCategory[];
  /** The categories actually picked lately, the latest first (a phone's Recent row) */
  lately?: readonly NamedCategory[];
  /** The payee typed in Add, for the hint */
  payee: string;
  /** The account Add is on, whose payees come first */
  accountId: string | null;
  /** The category chosen now, marked where it's listed (a phone's) */
  current?: string | null;
  /** A sheet over the entry (phones and tablets), with a header and Entry to go back */
  page: boolean;
  /**
   * A phone's sheet: the search waits for a tap (no keyboard until asked for) and stays at
   * the top as the list scrolls, and a drag puts the keyboard away
   */
  phone?: boolean;
  /** A computer's For row, where the search is typed */
  inputSlot?: HTMLElement | null;
  onPick: (id: string) => void;
  onCreate: (made: Omit<NewCategory, 'id'>) => void;
  onBack: () => void;
}

/** The payees and where they were last filed, read once the picker has a payee to look for */
function usePayees(accountId: string | null, payee: string) {
  const [payees, setPayees] = useState<PayeeCategory[]>([]);
  const wanted = accountId != null && payee.trim() !== '';
  useEffect(() => {
    if (!wanted || accountId == null) return;
    let current = true;
    // Only a hint: offline or failing, there is simply none
    api
      .getPayeeCategories(accountId)
      .then((answer) => current && setPayees(answer.payees))
      .catch(() => current && setPayees([]));
    return () => {
      current = false;
    };
  }, [accountId, wanted]);
  return wanted ? payees : [];
}

export default function CategoryPicker({
  kind,
  categories,
  nodes,
  recent,
  lately = [],
  payee,
  accountId,
  current = null,
  page,
  phone = false,
  inputSlot,
  onPick,
  onCreate,
  onBack,
}: CategoryPickerProps) {
  const [typed, setTyped] = useState('');
  const [choosingParent, setChoosingParent] = useState(false);
  const payees = usePayees(accountId, payee);
  const ids = {
    heading: useId(),
    recent: useId(),
    rest: useId(),
    create: useId(),
    panel: useId(),
    tab: useId(),
  };
  // A phone's: the top-level category whose subcategories show on the right, opening on the
  // one chosen (or holding it), else the one picked last, if it has any; and a new one being
  // named there, under it ('sub') or at the top level ('top')
  const holderOf = (id: string | null | undefined) =>
    nodes.find(
      (n) =>
        n.subcategories.length > 0 && (n.id === id || n.subcategories.some((c) => c.id === id)),
    )?.id;
  const [shownId, setShownId] = useState<string | null>(
    () => holderOf(current) ?? holderOf(lately[0]?.id) ?? null,
  );
  const shown = nodes.find((n) => n.id === shownId && n.subcategories.length > 0);
  const [naming, setNaming] = useState<'sub' | 'top' | null>(null);
  const [newName, setNewName] = useState('');
  const startNaming = (what: 'sub' | 'top' | null) => {
    setNaming(what);
    setNewName('');
  };
  const show = (id: string) => {
    setShownId(id);
    startNaming(null);
  };
  // Back closes a name being typed before the sheet; the two lists are no step of their own
  useBackDismiss(phone && naming != null, () => startNaming(null));
  // The one highlighted on the left in sight as the sheet opens, and the one chosen on the
  // right whenever its category is shown (else the right list from its top)
  const leftRef = useRef<HTMLDivElement>(null);
  const rightRef = useRef<HTMLDivElement>(null);
  const searching = typed.trim() !== '';
  useLayoutEffect(() => {
    if (!phone || searching) return;
    holdInSight(leftRef.current, leftRef.current?.querySelector('[aria-selected="true"]'));
  }, [phone, searching]);
  useLayoutEffect(() => {
    const list = rightRef.current;
    if (!phone || searching || list == null) return;
    list.scrollTop = 0;
    holdInSight(list, list.querySelector('[aria-current="true"]'));
  }, [phone, searching, shown?.id]);
  const listed = listedCategories(nodes);
  const name = typed.trim();
  const lower = name.toLowerCase();
  const dot = (id: string) => (
    <span
      className={classes.dot}
      style={{ background: categoryColour(categories, id) }}
    />
  );
  const pickButton = (c: NamedCategory, enter = false) => (
    <button
      key={c.id}
      type="button"
      className={`${classes.option} ${enter ? classes.optionOn : ''}`}
      onClick={() => onPick(c.id)}
    >
      {dot(c.id)}
      <span className={classes.optionText}>{c.fullName}</span>
      {enter && <Key>Enter</Key>}
    </button>
  );
  const plus = (
    <PlusIcon
      size={page ? 18 : 14}
      aria-hidden
    />
  );
  const check = (
    <CheckIcon
      size={18}
      aria-hidden
      className={classes.check}
    />
  );

  const found = name === '' ? [] : listed.filter((c) => c.fullName.toLowerCase().includes(lower));
  const exact = listed.some((c) => c.name.toLowerCase() === lower);
  const archived = categories.find(
    (c) => c.kind === kind && c.archived && c.name.toLowerCase() === lower,
  );
  const full = categories.length >= MAX_CATEGORIES;
  const hint = payeeHint(payee, kind, payees, categories);
  const creating = name !== '' && !exact && archived == null && !full;
  const kindWord = kind === 'expense' ? 'expense' : 'income';
  // What Enter takes, marked on a computer's list: a match, else the hint, else its own
  const enterFound = !page && name !== '' && found.length > 0;
  const enterOwn = !page && !enterFound && creating && hint == null;

  // Enter takes the first choice, as the computer's list marks it
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    if (found.length > 0 && name !== '') onPick(found[0].id);
    else if (creating) onCreate({ name, parentId: hint?.parentId ?? null });
  };

  // Why a new one can't go at the top level, or under `parentId`
  const fullText = `You can have up to ${MAX_CATEGORIES} categories, archived ones included`;
  const whyNoNew = (parentId: string | null) =>
    full ? fullText : whyNotUnder(categories, { id: '', kind }, parentId);
  const newTyped = newName.trim();
  const newLower = newTyped.toLowerCase();
  const sameName = listed.find((c) => c.name.toLowerCase() === newLower);
  const archivedName = categories.find(
    (c) => c.kind === kind && c.archived && c.name.toLowerCase() === newLower,
  );
  const whyNotName =
    newTyped === ''
      ? null
      : sameName != null
        ? `${sameName.fullName} is already a category`
        : archivedName != null
          ? `${archivedName.name} is archived. Bring it back in Categories to use it.`
          : null;
  const namingUnder = naming === 'sub' ? shown?.id ?? null : null;
  const canAdd =
    naming != null && newTyped !== '' && whyNotName == null && whyNoNew(namingUnder) == null;
  const addNew = () => {
    if (canAdd) onCreate({ name: newTyped, parentId: namingUnder });
  };
  /** New category, or New subcategory: what it opens, or why it can't be had, said in full */
  const newButton = (
    label: string,
    why: string | null,
    look: string,
    onOpen: () => void,
    open?: boolean,
  ) => (
    <button
      type="button"
      className={look}
      aria-disabled={why != null || undefined}
      aria-expanded={open}
      onClick={() => {
        if (why == null) onOpen();
      }}
    >
      {plus}
      <span className={classes.optionText}>
        {label}
        {why != null && <span className={classes.why}>{why}</span>}
      </span>
    </button>
  );
  const marked = (id: string) => (id === current ? { 'aria-current': true as const } : {});

  // A new one's name, on the right: full width, wrapping, every refusal said in full
  const nameForm = (parent: CategoryNode | undefined) => (
    <div className={classes.newForm}>
      <p
        id={ids.create}
        className={classes.newTitle}
      >
        {parent != null ? `New subcategory in ${parent.name}` : `New ${kindWord} category`}
      </p>
      <textarea
        className={classes.newName}
        aria-label="Name"
        placeholder="Name"
        // Two lines that wrap, so a long name shows whole as it's typed
        rows={2}
        value={newName}
        maxLength={MAX_CATEGORY_NAME}
        autoComplete="off"
        autoCapitalize="words"
        // React's types leave it off a text area, though browsers and React take it
        {...({ enterKeyHint: 'done' } as object)}
        // Asked for with a tap, so the keyboard comes up for it
        autoFocus
        onChange={(e) => setNewName(e.currentTarget.value.replace(/\s*\n\s*/g, ' '))}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          addNew();
        }}
      />
      <p className={classes.newCount}>{`${newName.length} of ${MAX_CATEGORY_NAME}`}</p>
      {whyNotName != null && (
        <p
          role="alert"
          className={classes.newWhy}
        >
          {whyNotName}
        </p>
      )}
      <div className={classes.newActions}>
        <button
          type="button"
          className={classes.newCancel}
          // Back to the list as it was, keeping nothing
          onClick={() => startNaming(null)}
        >
          Cancel
        </button>
        <button
          type="button"
          className={classes.newAdd}
          aria-disabled={!canAdd || undefined}
          onClick={addNew}
        >
          Add
        </button>
      </div>
    </div>
  );
  let body;
  if (phone && name === '') {
    const tabs = nodes.map((n) => n.id);
    // Up and Down move the keyboard along the left list; Enter or Space taps
    const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
      const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
      if (step === 0) return;
      e.preventDefault();
      const at = tabs.findIndex((id) => document.getElementById(`${ids.tab}-${id}`) === e.target);
      const next = tabs[(Math.max(at, 0) + step + tabs.length) % tabs.length];
      document.getElementById(`${ids.tab}-${next}`)?.focus();
    };
    const namingTop = naming === 'top';
    const rightShown = namingTop || shown != null;
    // A tap picks one with nothing under it, or the one already showing its subcategories;
    // any other shows what it holds
    const tapLeft = (n: CategoryNode) => {
      if (n.subcategories.length === 0 || (!namingTop && n.id === shown?.id)) onPick(n.id);
      else show(n.id);
    };
    const focusable = namingTop || shown == null ? nodes[0]?.id : shown.id;
    body = (
      <div className={rightShown ? classes.panes : `${classes.panes} ${classes.panesOne}`}>
        <div
          ref={leftRef}
          className={classes.paneLeft}
        >
          <div
            role="tablist"
            aria-label="Categories"
            aria-orientation="vertical"
            onKeyDown={onTabKey}
          >
            {nodes.map((n) => {
              const on = !namingTop && n.id === shown?.id;
              return (
                <button
                  key={n.id}
                  id={`${ids.tab}-${n.id}`}
                  type="button"
                  role="tab"
                  className={classes.sideRow}
                  aria-selected={on}
                  aria-controls={on ? ids.panel : undefined}
                  tabIndex={n.id === focusable ? 0 : -1}
                  {...marked(n.id)}
                  onClick={() => tapLeft(n)}
                >
                  {dot(n.id)}
                  <span className={classes.sideName}>{n.name}</span>
                  {n.id === current && check}
                </button>
              );
            })}
          </div>
          {newButton(
            'New category',
            whyNoNew(null),
            `${classes.sideRow} ${classes.sideNew}`,
            () => startNaming('top'),
            namingTop,
          )}
        </div>
        {rightShown && (
          <div
            ref={rightRef}
            id={ids.panel}
            role="tabpanel"
            className={classes.paneRight}
            aria-labelledby={!namingTop && shown != null ? `${ids.tab}-${shown.id}` : undefined}
            aria-label={namingTop ? `New ${kindWord} category` : undefined}
          >
            {namingTop
              ? nameForm(undefined)
              : shown != null && (
                  <>
                    {shown.subcategories.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className={classes.paneRow}
                        {...marked(c.id)}
                        onClick={() => onPick(c.id)}
                      >
                        <span className={classes.optionText}>{c.name}</span>
                        {c.id === current && check}
                      </button>
                    ))}
                    {naming === 'sub'
                      ? nameForm(shown)
                      : newButton(
                          'New subcategory',
                          whyNoNew(shown.id),
                          `${classes.paneRow} ${classes.paneNew}`,
                          () => startNaming('sub'),
                        )}
                  </>
                )}
          </div>
        )}
      </div>
    );
  } else if (choosingParent) {
    body = (
      <section
        aria-labelledby={ids.create}
        className={classes.pickSection}
      >
        <p
          id={ids.create}
          className={classes.pickLabel}
        >
          Put {name} under
        </p>
        <div className={classes.pickCard}>
          {nodes.map((node) => {
            const why = whyNotUnder(categories, { id: '', kind }, node.id);
            return (
              <button
                key={node.id}
                type="button"
                className={classes.option}
                aria-disabled={why != null}
                onClick={() => why == null && onCreate({ name, parentId: node.id })}
              >
                {dot(node.id)}
                <span className={classes.optionText}>
                  {node.name}
                  {why != null && <span className={classes.why}>{why}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    );
  } else if (name === '') {
    const rest = listed.filter((c) => !recent.some((r) => r.id === c.id));
    body = (
      <>
        <section
          aria-labelledby={ids.recent}
          className={classes.pickSection}
        >
          <p
            id={ids.recent}
            className={classes.pickLabel}
          >
            Recent
          </p>
          <div className={classes.pickCard}>{recent.map((c) => pickButton(c))}</div>
        </section>
        {rest.length > 0 && (
          <section
            aria-labelledby={ids.rest}
            className={classes.pickSection}
          >
            <p
              id={ids.rest}
              className={classes.pickLabel}
            >
              All categories
            </p>
            <div className={classes.pickCard}>{rest.map((c) => pickButton(c))}</div>
          </section>
        )}
      </>
    );
  } else {
    body = (
      <>
        {archived != null && !exact && (
          <p className={classes.pickNote}>
            {archived.name} is archived. Bring it back in Categories to use it.
          </p>
        )}
        {full && !exact && archived == null && (
          <p className={classes.pickNote}>
            You can have up to {MAX_CATEGORIES} categories, archived ones included
          </p>
        )}
        {/* A phone's search shows what's found first, then ways to make it, then Recent */}
        {phone && found.length > 0 && (
          <section
            aria-label="Found"
            className={classes.pickCard}
          >
            {found.map((c) => pickButton(c))}
          </section>
        )}
        {creating && (
          <section className={classes.pickSection}>
            <p
              id={ids.create}
              className={classes.pickLabel}
            >
              New category: {name}
            </p>
            <div
              className={classes.pickCard}
              role="listbox"
              aria-labelledby={page ? ids.create : undefined}
              aria-label={page ? undefined : `Create ${name}`}
            >
              {hint != null && (
                <button
                  type="button"
                  role="option"
                  aria-selected
                  className={`${classes.option} ${classes.optionOn}`}
                  onClick={() => onCreate({ name, parentId: hint.parentId })}
                >
                  {plus}
                  <span className={classes.optionText}>
                    Under {hint.parentName}
                    <span className={classes.why}>{hint.text}</span>
                  </span>
                  {!page && <Key>Enter</Key>}
                </button>
              )}
              <button
                type="button"
                role="option"
                aria-selected={hint == null && !enterFound}
                className={`${classes.option} ${enterOwn ? classes.optionOn : ''}`}
                onClick={() => onCreate({ name, parentId: null })}
              >
                {plus}
                <span className={classes.optionText}>As its own {kindWord} category</span>
                {enterOwn && <Key>Enter</Key>}
              </button>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className={classes.option}
                onClick={() => setChoosingParent(true)}
              >
                {plus}
                <span className={classes.optionText}>Under another category</span>
                {page && (
                  <ForwardIcon
                    size={16}
                    aria-hidden
                  />
                )}
              </button>
            </div>
          </section>
        )}
        {!phone && found.length > 0 && (
          <div className={classes.pickCard}>
            {found.map((c, i) => pickButton(c, enterFound && i === 0))}
          </div>
        )}
        {/* A phone keeps the recent ones under what's typed (R-Add-Pick) */}
        {page && recent.length > 0 && (
          <section
            aria-labelledby={ids.recent}
            className={classes.pickSection}
          >
            <p
              id={ids.recent}
              className={classes.pickLabel}
            >
              Recent
            </p>
            <div className={classes.pickCard}>{recent.map((c) => pickButton(c))}</div>
          </section>
        )}
      </>
    );
  }

  const search = (
    <input
      className={classes.search}
      type="search"
      aria-label="Find or create a category"
      value={typed}
      maxLength={MAX_CATEGORY_NAME}
      autoComplete="off"
      data-autofocus={!phone || undefined}
      // A phone's waits for a tap: no keyboard until it's asked for
      autoFocus={!phone}
      enterKeyHint={phone ? 'search' : undefined}
      placeholder={phone ? 'Search or add a category' : undefined}
      onChange={(e) => {
        setTyped(e.currentTarget.value);
        setChoosingParent(false);
        startNaming(null);
      }}
      onKeyDown={onKeyDown}
    />
  );

  if (!page) {
    return (
      <>
        {inputSlot != null && createPortal(search, inputSlot)}
        <div className={classes.pickList}>{body}</div>
      </>
    );
  }

  // A phone's Recent: one short row of the categories picked lately, over the two lists
  const recentRow = phone && name === '' && lately.length > 0 && (
    <div className={classes.recentBar}>
      <span
        id={ids.recent}
        className={classes.recentLabel}
      >
        Recent
      </span>
      <div
        role="group"
        aria-labelledby={ids.recent}
        className={classes.recentRow}
      >
        {lately.map((c) => (
          <button
            key={c.id}
            type="button"
            className={classes.chip}
            {...marked(c.id)}
            onClick={() => onPick(c.id)}
          >
            {dot(c.id)}
            {c.fullName}
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div
      className={phone ? `${classes.pickSheet} ${classes.pickSheetPanes}` : classes.pickSheet}
      role="dialog"
      aria-labelledby={phone ? undefined : ids.heading}
      aria-label={phone ? 'Category' : undefined}
      onTouchMove={phone ? blurOnDrag : undefined}
    >
      <div className={phone ? classes.pickTop : classes.pickTopPlain}>
        <div className={classes.pickHeader}>
          <BackButton onClick={onBack}>Entry</BackButton>
          <h2 id={ids.heading}>Category</h2>
          <span className={classes.headerSpace} />
        </div>
        <label className={classes.searchBox}>
          <SearchIcon
            size={18}
            aria-hidden
          />
          {search}
        </label>
      </div>
      {recentRow}
      {/* A phone's lists, or what's found, fill the rest of the sheet and scroll on their own */}
      {phone ? name === '' ? body : <div className={classes.found}>{body}</div> : body}
    </div>
  );
}
