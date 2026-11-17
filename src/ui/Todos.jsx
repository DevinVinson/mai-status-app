import { useState } from "preact/hooks";
import { Icon } from "./icons.jsx";
import { TODO_STATUSES } from "../store.js";

const LANE_LABEL = { todo: "To do", doing: "Doing", done: "Done" };

export function QuickAdd({ store, status = "todo", placeholder = "Add a todo and press Enter" }) {
  const [text, setText] = useState("");
  return (
    <form
      class="st-quickadd"
      onSubmit={(e) => {
        e.preventDefault();
        if (store.addTodo({ title: text, status })) setText("");
      }}
    >
      <input class="st-field" aria-label="New todo" placeholder={placeholder} value={text} maxLength={500} onInput={(e) => setText(e.currentTarget.value)} />
      <button type="submit" class="st-btn st-btn--icon" aria-label="Add todo" title="Add todo" disabled={!text.trim()}>
        <Icon.plus />
      </button>
    </form>
  );
}

function EditableTitle({ todo, store }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(todo.title);
  if (editing) {
    const save = () => {
      const v = value.trim();
      if (v && v !== todo.title) store.updateTodo(todo.id, { title: v });
      setEditing(false);
    };
    return (
      <input
        class="st-field st-field--inline"
        aria-label="Edit todo"
        value={value}
        ref={(el) => el && el.focus()}
        onInput={(e) => setValue(e.currentTarget.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === "Enter") save();
          if (e.key === "Escape") {
            setValue(todo.title);
            setEditing(false);
          }
        }}
      />
    );
  }
  return (
    <span class={`st-todo__title${todo.status === "done" ? " st-todo__title--done" : ""}`} onDblClick={() => setEditing(true)} title="Double-click to edit">
      {todo.title}
    </span>
  );
}

export function TodoRow({ todo, store, compact = false }) {
  const idx = TODO_STATUSES.indexOf(todo.status);
  return (
    <li class="st-todo">
      <input
        type="checkbox"
        class="st-check"
        aria-label={todo.status === "done" ? `Reopen ${todo.title}` : `Complete ${todo.title}`}
        checked={todo.status === "done"}
        onChange={(e) => store.updateTodo(todo.id, { status: e.currentTarget.checked ? "done" : "todo" })}
      />
      <div class="st-todo__body">
        <EditableTitle todo={todo} store={store} />
        {todo.link ? (
          <a class="st-todo__link" href={todo.link.url} target="_blank" rel="noopener noreferrer">{todo.link.ref}</a>
        ) : null}
      </div>
      {!compact ? (
        <div class="st-todo__actions">
          {todo.status !== "done" ? (
            <button type="button" class="st-btn st-btn--xs" onClick={() => store.updateTodo(todo.id, { status: todo.status === "doing" ? "todo" : "doing" })}>
              {todo.status === "doing" ? "Pause" : "Start"}
            </button>
          ) : null}
          <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label={`Delete ${todo.title}`} title="Delete" onClick={() => store.removeTodo(todo.id)}>
            <Icon.trash />
          </button>
        </div>
      ) : todo.status === "doing" ? (
        <span class="st-badge st-badge--doing">Doing</span>
      ) : null}
      <span class="st-sr">{LANE_LABEL[TODO_STATUSES[idx]]}</span>
    </li>
  );
}

function ListView({ store, todos }) {
  const [showDone, setShowDone] = useState(false);
  const lanes = TODO_STATUSES.map((s) => [s, todos.filter((t) => t.status === s)]);
  return (
    <div class="st-stack">
      {lanes.map(([status, list]) => {
        if (status === "done" && !list.length) return null;
        const hidden = status === "done" && !showDone;
        return (
          <section class="st-section" key={status} aria-label={LANE_LABEL[status]}>
            <header class="st-section__head">
              {status === "done" ? (
                <button type="button" class="st-section__toggle" aria-expanded={showDone} onClick={() => setShowDone((v) => !v)}>
                  <Icon.chevron class={`st-chevron${showDone ? " st-chevron--open" : ""}`} />
                  <h3>{LANE_LABEL[status]}</h3>
                  <span class="st-count">{list.length}</span>
                </button>
              ) : (
                <>
                  <h3 class="st-section__title">{LANE_LABEL[status]}</h3>
                  <span class="st-count">{list.length}</span>
                </>
              )}
              {status === "done" ? <button type="button" class="st-link" onClick={() => store.clearDone()}>Clear done</button> : null}
            </header>
            {hidden ? null : list.length ? (
              <ul class="st-todos">{list.map((t) => <TodoRow key={t.id} todo={t} store={store} />)}</ul>
            ) : (
              <p class="st-empty-line">{status === "doing" ? "Start a todo to see it here." : "Nothing to do. Nice."}</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function BoardView({ store, todos }) {
  const [dragId, setDragId] = useState(null);
  const [over, setOver] = useState(null);

  const drop = (status, beforeId = null) => {
    if (dragId) store.moveTodo(dragId, status, beforeId);
    setDragId(null);
    setOver(null);
  };

  return (
    <div class="st-board">
      {TODO_STATUSES.map((status, laneIdx) => {
        const list = todos.filter((t) => t.status === status);
        return (
          <section
            key={status}
            class={`st-lane${over === status ? " st-lane--over" : ""}`}
            aria-label={LANE_LABEL[status]}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(status);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) setOver(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              drop(status);
            }}
          >
            <header class="st-lane__head">
              <h3>{LANE_LABEL[status]}</h3>
              <span class="st-count">{list.length}</span>
            </header>
            {status !== "done" ? <QuickAdd store={store} status={status} placeholder="Add…" /> : null}
            <ul class="st-lane__cards">
              {list.map((t) => (
                <li
                  key={t.id}
                  class={`st-card st-kcard${dragId === t.id ? " st-kcard--drag" : ""}`}
                  draggable
                  onDragStart={(e) => {
                    setDragId(t.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", t.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOver(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (dragId !== t.id) drop(status, t.id);
                  }}
                >
                  <EditableTitle todo={t} store={store} />
                  {t.link ? <a class="st-todo__link" href={t.link.url} target="_blank" rel="noopener noreferrer">{t.link.ref}</a> : null}
                  <div class="st-kcard__actions">
                    <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label={`Move ${t.title} left`} disabled={laneIdx === 0}
                      onClick={() => store.moveTodo(t.id, TODO_STATUSES[laneIdx - 1])}>‹</button>
                    <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label={`Move ${t.title} right`} disabled={laneIdx === TODO_STATUSES.length - 1}
                      onClick={() => store.moveTodo(t.id, TODO_STATUSES[laneIdx + 1])}>›</button>
                    <button type="button" class="st-btn st-btn--icon st-btn--ghost" aria-label={`Delete ${t.title}`} onClick={() => store.removeTodo(t.id)}>
                      <Icon.trash />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

export function Todos({ store, state }) {
  const view = state.config.todos?.view === "board" ? "board" : "list";
  const todos = [...state.todos].sort((a, b) => a.order - b.order);
  return (
    <div class="st-stack">
      <div class="st-toolbar">
        <div class="st-segmented" role="group" aria-label="Todo view">
          <button type="button" aria-pressed={view === "list"} onClick={() => store.updateConfig({ todos: { view: "list" } })}>
            <Icon.list /> List
          </button>
          <button type="button" aria-pressed={view === "board"} onClick={() => store.updateConfig({ todos: { view: "board" } })}>
            <Icon.board /> Board
          </button>
        </div>
        {view === "list" ? <div class="st-grow"><QuickAdd store={store} /></div> : null}
      </div>
      {view === "board" ? <BoardView store={store} todos={todos} /> : <ListView store={store} todos={todos} />}
    </div>
  );
}
