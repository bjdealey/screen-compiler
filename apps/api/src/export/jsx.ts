import {
  growWrapperStyle,
  PROP_NAME_PATTERN,
  groupStyle,
  type ComponentRef,
  type GroupNode,
  type InstanceNode,
  type JsonValue,
  type LayoutNode,
  type PropValue,
} from '@screen-compiler/shared';

/** The identifier an instance's component is written as (chosen by the import step). */
export type ComponentName = (ref: ComponentRef) => string;

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

/** A JS string literal. JSON.stringify output is valid JS; the line separators are escaped too. */
function stringLiteral(text: string): string {
  return JSON.stringify(text)
    .split(LINE_SEPARATOR)
    .join('\\u2028')
    .split(PARAGRAPH_SEPARATOR)
    .join('\\u2029');
}

function numberLiteral(value: number): string {
  return Object.is(value, -0) ? '-0' : String(value);
}

/** A JS expression for a JSON value. Own `__proto__` keys are computed so they stay own. */
function jsonLiteral(value: JsonValue): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return stringLiteral(value);
    case 'number':
      return numberLiteral(value);
    case 'boolean':
      return String(value);
  }
  if (Array.isArray(value)) return `[${value.map(jsonLiteral).join(',')}]`;
  const members = Object.entries(value).map(([key, member]) => {
    const name = key === '__proto__' ? `[${stringLiteral(key)}]` : stringLiteral(key);
    return `${name}:${jsonLiteral(member)}`;
  });
  return `{${members.join(',')}}`;
}

/** A style object as an inline JSX style expression. */
function styleLiteral(style: Record<string, unknown>): string {
  const members = Object.entries(style)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}:${jsonLiteral(value as JsonValue)}`);
  return `{{${members.join(',')}}}`;
}

/** The JSX attribute value expression for a prop value, braces included. */
function propExpression(value: PropValue): string {
  switch (value.kind) {
    case 'string':
    case 'node':
      return `{${stringLiteral(value.value)}}`;
    case 'enum':
      return typeof value.value === 'string'
        ? `{${stringLiteral(value.value)}}`
        : `{${numberLiteral(value.value)}}`;
    case 'number':
      return `{${numberLiteral(value.value)}}`;
    case 'boolean':
      return `{${value.value}}`;
    case 'json':
      return `{${jsonLiteral(value.value)}}`;
    case 'element':
      return '{<></>}';
    case 'function': {
      const head = value.isAsync ? 'async () =>' : '() =>';
      if (value.returns === undefined) return `{${head} {}}`;
      const body = jsonLiteral(value.returns);
      // An object literal after => would parse as a block.
      return `{${head} ${body.startsWith('{') ? `(${body})` : body}}`;
    }
  }
}

const COMPONENT_NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/** The tag name for a component. It is written raw, so it must be an identifier. */
function tagName(node: InstanceNode, nameOf: ComponentName): string {
  const name = nameOf(node.component);
  if (!COMPONENT_NAME_PATTERN.test(name)) {
    throw new Error(`Component name ${JSON.stringify(name)} is not a valid JSX identifier`);
  }
  return name;
}

/** A prop name is written raw as an attribute, so it must be a JSX attribute name. */
function attributeName(prop: string): string {
  if (!PROP_NAME_PATTERN.test(prop)) {
    throw new Error(`Prop name ${JSON.stringify(prop)} is not a valid JSX attribute name`);
  }
  return prop;
}

function instanceJsx(node: InstanceNode, nameOf: ComponentName): string {
  const name = tagName(node, nameOf);
  const attributes = Object.entries(node.props)
    .filter((entry): entry is [string, PropValue] => entry[1] !== undefined)
    .map(([prop, value]) => ` ${attributeName(prop)}=${propExpression(value)}`)
    .join('');
  const { children } = node;
  let element: string;
  if (children === null || (Array.isArray(children) && children.length === 0)) {
    element = `<${name}${attributes} />`;
  } else if (typeof children === 'string') {
    element = `<${name}${attributes}>{${stringLiteral(children)}}</${name}>`;
  } else {
    element = `<${name}${attributes}>${children.map((child) => nodeJsx(child, nameOf)).join('')}</${name}>`;
  }
  return node.grow
    ? `<div style=${styleLiteral({ ...growWrapperStyle })}>${element}</div>`
    : element;
}

function groupJsx(node: GroupNode, nameOf: ComponentName): string {
  const open = `<div style=${styleLiteral({ ...groupStyle(node) })}`;
  if (node.children.length === 0) return `${open} />`;
  return `${open}>${node.children.map((child) => nodeJsx(child, nameOf)).join('')}</div>`;
}

function nodeJsx(node: LayoutNode, nameOf: ComponentName): string {
  return node.type === 'group' ? groupJsx(node, nameOf) : instanceJsx(node, nameOf);
}

/**
 * The JSX for a screen's layout tree, unformatted: a group is a `<div>` with `groupStyle`, a
 * growing instance is wrapped in a `<div>` with `growWrapperStyle`. Strings and text are
 * written as `{"..."}` expressions so whitespace, quotes, braces and `<` survive exactly.
 *
 * Throws if a prop name or a component name from `nameOf` is not a valid JSX identifier, since
 * both are written raw.
 *
 * Walks recursively; screens are validated to nest at most 64 deep.
 */
export function layoutToJsx(root: GroupNode, nameOf: ComponentName): string {
  return nodeJsx(root, nameOf);
}
