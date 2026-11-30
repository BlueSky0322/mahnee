import { DownIcon, ForwardIcon, PlusIcon, SearchIcon } from '../ui/icons';
import type { KeyboardEvent } from 'react';
import type { CSSProperties } from 'react';
import { Fragment, useEffect, useId, useRef, useState } from 'react';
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
// A phone's sheet browses instead: every top-level category of the kind as tiles, the
// subcategories used lately in a short row above them. A tile with subcategories opens them
// in place, in a panel under its row of tiles (the category itself, each subcategory, New
// subcategory), the other tiles staying put; Back closes the panel before the sheet. Search
// narrows in place. New category and New subcategory name it in a full-width field in the
// panel, saying in full why a name or a place can't be had.

/** A phone's New category, open as its own panel */
const NEW_ONE = 'new';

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
  };
  // A phone's: the category whose subcategories are open under its row of tiles (NEW_ONE
  // for New category's own), opening on the one holding the subcategory chosen, and whether
  // a new one is being named in it
  const [expanded, setExpanded] = useState<string | null>(() =>
    phone ? nodes.find((n) => n.subcategories.some((c) => c.id === current))?.id ?? null : null,
  );
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState('');
  const openPanel = (id: string | null, name = false) => {
    setExpanded(id);
    setNaming(name);
    setNewName('');
  };
  // Back closes an open panel, and a name half typed in it, before the sheet. The sheet's own
  // Back is taken (by Add) after this first draws, so a panel open from the start takes its
  // Back once drawn, to stand over the sheet's.
  const [drawn, setDrawn] = useState(false);
  useEffect(() => setDrawn(true), []);
  useBackDismiss(phone && drawn && expanded != null, () => openPanel(null));
  // A panel opened below what shows is scrolled into sight
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (expanded == null) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    panelRef.current?.scrollIntoView?.({ block: 'nearest', behavior: still ? 'auto' : 'smooth' });
  }, [expanded]);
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
  const namingUnder = expanded === NEW_ONE ? null : expanded;
  const canAdd = naming && newTyped !== '' && whyNotName == null && whyNoNew(namingUnder) == null;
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
  const recentSubs = recent.filter((c) => !nodes.some((n) => n.id === c.id));

  // A new one's name, in the open panel: full width, wrapping, every refusal said in full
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
          onClick={() => {
            // Back to the chips, or for New category, closed
            if (expanded === NEW_ONE) openPanel(null);
            else openPanel(expanded);
          }}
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
  // The open panel, across the grid under its tile's row, pointing up at its tile
  const panelFor = (id: string, column: number) => {
    const parent = nodes.find((n) => n.id === id);
    return (
      <div
        ref={panelRef}
        key={`panel-${id}`}
        id={ids.panel}
        role="group"
        aria-label={parent?.name ?? `New ${kindWord} category`}
        className={classes.panel}
        style={{ '--caret': column } as CSSProperties}
      >
        {parent != null && (
          <div className={classes.panelChips}>
            <button
              type="button"
              className={classes.chip}
              aria-label={`Use ${parent.name}`}
              {...marked(parent.id)}
              onClick={() => onPick(parent.id)}
            >
              {dot(parent.id)}
              {parent.name}
            </button>
            {parent.subcategories.map((c) => (
              <button
                key={c.id}
                type="button"
                className={classes.chip}
                {...marked(c.id)}
                onClick={() => onPick(c.id)}
              >
                {c.name}
              </button>
            ))}
            {!naming &&
              newButton(
                'New subcategory',
                whyNoNew(parent.id),
                `${classes.chip} ${classes.chipNew}`,
                () => openPanel(parent.id, true),
              )}
          </div>
        )}
        {naming && nameForm(parent)}
      </div>
    );
  };

  let body;
  if (phone && name === '') {
    const tileButtons = nodes.map((n) => {
      const count = n.subcategories.length;
      // Holding the category chosen, or being it
      const holds = n.id === current || n.subcategories.some((c) => c.id === current);
      const open = expanded === n.id;
      return (
        <button
          key={n.id}
          type="button"
          className={classes.tile}
          aria-label={
            count > 0
              ? `${n.name}, ${count} ${count === 1 ? 'subcategory' : 'subcategories'}`
              : undefined
          }
          aria-expanded={count > 0 ? open : undefined}
          aria-controls={open ? ids.panel : undefined}
          {...(holds && { 'aria-current': true as const })}
          onClick={() => {
            if (count === 0) onPick(n.id);
            // The same one again closes it; another moves it there
            else openPanel(open ? null : n.id);
          }}
        >
          {dot(n.id)}
          <span className={classes.tileName}>{n.name}</span>
          {count > 0 && (
            <span className={classes.tileMore}>
              {count}
              <DownIcon
                size={12}
                aria-hidden
                className={open ? classes.tileOpen : undefined}
              />
            </span>
          )}
        </button>
      );
    });
    const newTile = newButton(
      'New category',
      whyNoNew(null),
      `${classes.tile} ${classes.tileNew}`,
      () => openPanel(expanded === NEW_ONE ? null : NEW_ONE, expanded !== NEW_ONE),
      expanded === NEW_ONE,
    );
    const all = [...tileButtons, <Fragment key="new">{newTile}</Fragment>];
    // The panel goes after the last tile of the open one's row of three
    const openAt = expanded === NEW_ONE ? nodes.length : nodes.findIndex((n) => n.id === expanded);
    const rowEnd = openAt < 0 ? -1 : Math.min(openAt - (openAt % 3) + 2, all.length - 1);
    const cells = all.flatMap((cell, i) =>
      i === rowEnd ? [cell, panelFor(expanded!, openAt % 3)] : [cell],
    );
    body = (
      <div className={classes.browse}>
        {recentSubs.length > 0 && (
          <div className={classes.pickSection}>
            <p
              id={ids.recent}
              className={classes.pickLabel}
            >
              Recent
            </p>
            <div
              role="group"
              aria-labelledby={ids.recent}
              className={classes.recentRow}
            >
              {recentSubs.map((c) => (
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
        )}
        <div className={classes.pickSection}>
          <p
            id={ids.rest}
            className={classes.pickLabel}
          >
            All categories
          </p>
          <div
            role="group"
            aria-labelledby={ids.rest}
            className={classes.tiles}
          >
            {cells}
          </div>
        </div>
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
          <div className={classes.pickCard}>{found.map((c) => pickButton(c))}</div>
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

  return (
    <div
      className={classes.pickSheet}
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
      {body}
    </div>
  );
}
