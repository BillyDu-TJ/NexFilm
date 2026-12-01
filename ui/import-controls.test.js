const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class FakeClassList {
    constructor(element) {
        this.element = element;
        this.values = new Set();
    }
    add(...values) {
        values.forEach(value => this.values.add(value));
    }
    remove(...values) {
        values.forEach(value => this.values.delete(value));
    }
    contains(value) {
        return this.values.has(value);
    }
    toggle(value, force) {
        const next = force === undefined ? !this.values.has(value) : Boolean(force);
        if (next) this.values.add(value);
        else this.values.delete(value);
        return next;
    }
}

function fakeElement(tagName) {
    const element = {
        tagName: tagName.toUpperCase(),
        children: [],
        options: [],
        selectedOptions: [],
        dataset: {},
        style: {},
        value: '',
        textContent: '',
        disabled: false,
        parentNode: null,
        listeners: new Map(),
        attributes: new Map(),
        classList: null,
        appendChild(child) {
            child.parentNode = element;
            element.children.push(child);
            if (child.tagName === 'OPTION') element.options.push(child);
            return child;
        },
        append(...children) {
            children.forEach(child => element.appendChild(child));
        },
        insertBefore(child, reference) {
            child.parentNode = element;
            const index = reference ? element.children.indexOf(reference) : -1;
            if (index >= 0) element.children.splice(index, 0, child);
            else element.children.push(child);
            if (child.tagName === 'OPTION') element.options.push(child);
            return child;
        },
        replaceChildren(...children) {
            element.children = [];
            element.options = [];
            children.forEach(child => element.appendChild(child));
        },
        addEventListener(type, listener) {
            if (!element.listeners.has(type)) element.listeners.set(type, []);
            element.listeners.get(type).push(listener);
        },
        dispatchEvent(event) {
            event.target = event.target || element;
            (element.listeners.get(event.type) || []).forEach(listener => listener(event));
            return true;
        },
        click() {
            return element.dispatchEvent({ type: 'click' });
        },
        setAttribute(name, value) {
            element.attributes.set(name, String(value));
        },
        getAttribute(name) {
            return element.attributes.get(name) ?? null;
        },
        getBoundingClientRect() {
            return { top: 0, left: 0, right: 200, bottom: 200, width: 200, height: 200 };
        },
        closest() {
            return null;
        },
        focus() {},
    };
    element.classList = new FakeClassList(element);
    Object.defineProperty(element, 'className', {
        get() {
            return [...element.classList.values].join(' ');
        },
        set(value) {
            element.classList.values = new Set(String(value).split(/\s+/).filter(Boolean));
        },
    });
    return element;
}

const created = [];
const elements = new Map();
function register(element) {
    created.push(element);
    return element;
}

const document = {
    body: fakeElement('body'),
    createElement: tag => register(fakeElement(tag)),
    getElementById(id) {
        if (!elements.has(id)) {
            const element = register(fakeElement(id === 'roll-date' ? 'input' : 'select'));
            element.parentNode = fakeElement('div');
            elements.set(id, element);
        }
        return elements.get(id);
    },
    addEventListener() {},
};
for (const id of ['roll-format', 'roll-camera-select', 'roll-film-select', 'continue-roll-select']) {
    document.getElementById(id);
}
const dateInput = document.getElementById('roll-date');
dateInput.value = '2026-11-30';

const sandbox = {
    console,
    document,
    window: { addEventListener() {} },
    MutationObserver: class {
        observe() {}
    },
    requestAnimationFrame: callback => callback(),
    Event: class {
        constructor(type, init = {}) {
            this.type = type;
            this.bubbles = Boolean(init.bubbles);
        }
    },
    Intl,
};
vm.runInNewContext(
    fs.readFileSync(path.join(__dirname, 'import-controls.js'), 'utf8'),
    sandbox,
    { filename: 'ui/import-controls.js' }
);

const trigger = created.find(element => element.classList.contains('custom-date-trigger'));
const next = created.find(element =>
    element.classList.contains('custom-date-nav') && element.textContent === '›'
);
const previous = created.find(element =>
    element.classList.contains('custom-date-nav') && element.textContent === '‹'
);
const grid = created.find(element => element.classList.contains('custom-date-grid'));
assert.ok(trigger && next && previous && grid, 'custom date control was not built');

const dayCount = () => grid.children
    .filter(element => element.classList.contains('custom-date-day')).length;

trigger.click();
assert.equal(dayCount(), 30, 'November must open with 30 days');
next.click();
assert.equal(dayCount(), 31, 'Next month must move November to December');
previous.click();
assert.equal(dayCount(), 30, 'Previous month must return December to November');

console.log('Import date controls verified.');
