// Shared alias-aware scanner for `location` writes in built JavaScript.
//
// Used by scripts/patch-location-writes.mjs (which rewrites every write into
// an anchor-click navigation) and scripts/verify-served-no-location-writes.mjs
// (which fails the build when any write survives in the served output).
//
// Why a scanner at all: QA's security probe flags a served script that writes
// `location` from a target it cannot prove literal. The writes that keep
// coming back do not look like `window.location.href = url`; the framework
// binds the location object to a short local first:
//
//   let e = window.location; E.pendingPush ? e.assign(u) : e.replace(u)
//
// so detection has to follow aliases (`let/const/var x = window.location`,
// bare `location`, destructured `{location: l} = window`) through the right
// lexical scopes, or the write hides behind a one-letter name. String-level
// matching is not used for the rewrite: `location.replace(` also appears
// inside bundled strings and data, where a text rewrite once corrupted two
// served chunks (the whole app came back blank until that pass was reverted).
import * as acorn from "acorn";

export function parseAny(text) {
  const base = {
    ecmaVersion: "latest",
    allowReturnOutsideFunction: true,
    allowAwaitOutsideFunction: true,
    allowHashBang: true,
  };
  try {
    return acorn.parse(text, { ...base, sourceType: "module" });
  } catch {
    try {
      return acorn.parse(text, { ...base, sourceType: "script" });
    } catch {
      return null;
    }
  }
}

// Receivers whose `.location` member is the browser's location object.
const RECEIVER_OBJECTS = new Set([
  "window",
  "self",
  "globalThis",
  "document",
  "top",
  "parent",
  "frames",
]);

function childNodes(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) if (item && typeof item.type === "string") out.push(item);
    } else if (value && typeof value.type === "string") {
      out.push(value);
    }
  }
  return out;
}

function isScopeNode(node) {
  return (
    node.type === "Program" ||
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "BlockStatement" ||
    node.type === "StaticBlock" ||
    node.type === "CatchClause" ||
    node.type === "ForStatement" ||
    node.type === "ForInStatement" ||
    node.type === "ForOfStatement" ||
    node.type === "SwitchStatement"
  );
}

// Nearest binding for `name` in the scope chain: "alias" (bound to a location
// object), "other" (a local that shadows the name), or undefined (free
// identifier — for `location`, the global itself).
function resolveName(chain, name) {
  for (let i = chain.length - 1; i >= 0; i -= 1) {
    const bound = chain[i].names.get(name);
    if (bound !== undefined) return bound;
  }
  return undefined;
}

function registerName(chain, name, kind, varKind) {
  if (!name) return;
  let scope = chain[chain.length - 1];
  if (varKind === "var") {
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      if (chain[i].isFunction) {
        scope = chain[i];
        break;
      }
    }
  }
  scope.names.set(name, kind);
}

// `<window|self|globalThis|document|top|parent|frames>.location` — or the bare
// global `location` when no local binding shadows it.
function directLocationRef(node, chain) {
  if (node.type === "Identifier") {
    if (node.name === "location" && resolveName(chain, "location") === undefined) return "direct";
    return undefined;
  }
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === "location" &&
    node.object.type === "Identifier" &&
    RECEIVER_OBJECTS.has(node.object.name) &&
    resolveName(chain, node.object.name) === undefined
  ) {
    return "direct";
  }
  if (
    node.type === "MemberExpression" &&
    node.computed &&
    node.property.type === "Literal" &&
    node.property.value === "location" &&
    node.object.type === "Identifier" &&
    RECEIVER_OBJECTS.has(node.object.name) &&
    resolveName(chain, node.object.name) === undefined
  ) {
    return "direct";
  }
  return undefined;
}

// Anything that evaluates to a location object: a direct expression or a
// previously bound alias.
function locationRef(node, chain) {
  const direct = directLocationRef(node, chain);
  if (direct) return direct;
  if (node.type === "Identifier") {
    const bound = resolveName(chain, node.name);
    if (bound === "alias") return "alias";
  }
  return undefined;
}

// Is this initialiser a location object (possibly conditionally, when every
// branch is one)?
function initIsLocation(init, chain) {
  if (!init) return false;
  switch (init.type) {
    case "MemberExpression":
    case "Identifier":
      return locationRef(init, chain) !== undefined;
    case "ConditionalExpression":
      return initIsLocation(init.consequent, chain) && initIsLocation(init.alternate, chain);
    case "LogicalExpression":
      return initIsLocation(init.left, chain) && initIsLocation(init.right, chain);
    case "SequenceExpression":
      return initIsLocation(init.expressions[init.expressions.length - 1], chain);
    default:
      return false;
  }
}

function memberPropertyName(member) {
  if (member.computed) {
    return member.property.type === "Literal" && typeof member.property.value === "string"
      ? member.property.value
      : null;
  }
  return member.property.type === "Identifier" ? member.property.name : null;
}

// Every `location` write in the file: assignment to `location`, to any of its
// members (`href`, `search`, `hash`, …), to `<receiver>.location`, and
// `assign`/`replace` calls — through direct receivers and through aliases.
// Literals are reported too: the served output must carry no location write
// at all, so no scanner heuristic can disagree with the build again.
export function scanLocationWrites(ast) {
  const detections = [];
  const rootScope = { names: new Map(), isFunction: false };

  const visit = (node, chain) => {
    if (!node || typeof node.type !== "string") return;

    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") {
      const kind = node.init && initIsLocation(node.init, chain) ? "alias" : "other";
      const varKind = node.parentKind || "let";
      registerName(chain, node.id.name, kind, varKind);
    } else if (
      node.type === "VariableDeclarator" &&
      node.id.type === "ObjectPattern" &&
      initIsLocation(node.init, chain)
    ) {
      for (const prop of node.id.properties) {
        if (prop.type !== "Property") continue;
        const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.type === "Literal" ? String(prop.key.value) : null;
        if (key === "location" && prop.value.type === "Identifier") {
          registerName(chain, prop.value.name, "alias", node.parentKind || "let");
        } else if (prop.value.type === "Identifier") {
          registerName(chain, prop.value.name, "other", node.parentKind || "let");
        }
      }
    }

    if (node.type === "AssignmentExpression") {
      const { left, right, operator } = node;
      if (left.type === "Identifier") {
        if (left.name === "location" && resolveName(chain, "location") === undefined) {
          detections.push({ start: node.start, end: node.end, argStart: right.start, argEnd: right.end, kind: "write-location" });
        }
      } else if (left.type === "MemberExpression") {
        const prop = memberPropertyName(left);
        if (prop === "location") {
          if (
            left.object.type === "Identifier" &&
            RECEIVER_OBJECTS.has(left.object.name) &&
            resolveName(chain, left.object.name) === undefined
          ) {
            detections.push({ start: node.start, end: node.end, argStart: right.start, argEnd: right.end, kind: "write-receiver-location" });
          }
        } else if (prop && locationRef(left.object, chain)) {
          detections.push({
            start: node.start,
            end: node.end,
            argStart: right.start,
            argEnd: right.end,
            kind: "write-location-member",
            compound: operator !== "=",
            compoundOperator: operator,
            objectStart: left.object.start,
            objectEnd: left.object.end,
          });
        }
      }
    }

    if (node.type === "CallExpression" && node.callee.type === "MemberExpression") {
      const prop = memberPropertyName(node.callee);
      if ((prop === "assign" || prop === "replace") && node.arguments.length === 1 && node.arguments[0].type !== "SpreadElement") {
        if (locationRef(node.callee.object, chain)) {
          detections.push({
            start: node.start,
            end: node.end,
            argStart: node.arguments[0].start,
            argEnd: node.arguments[0].end,
            kind: "call-assign-replace",
          });
        }
      }
    }

    // Walk children, entering scopes as they open.
    for (const child of childNodes(node)) {
      if (isScopeNode(child)) {
        const scope = { names: new Map(), isFunction: child.type.includes("Function") };
        let inner = chain.concat(scope);
        if (child.type === "FunctionDeclaration" || child.type === "FunctionExpression") {
          if (child.id && child.id.name) registerName(chain, child.id.name, "other", "let");
          for (const param of child.params) collectPatternNames(param, inner);
        } else if (child.type === "ArrowFunctionExpression") {
          for (const param of child.params) collectPatternNames(param, inner);
        } else if (child.type === "CatchClause" && child.param) {
          collectPatternNames(child.param, inner);
        }
        visit(child, inner);
      } else {
        // Carry the declaration kind (var/let/const) down to its declarators.
        if (node.type === "VariableDeclaration") child.parentKind = node.kind;
        visit(child, chain);
      }
    }
  };

  function collectPatternNames(pattern, chain) {
    if (!pattern) return;
    if (pattern.type === "Identifier") registerName(chain, pattern.name, "other", "let");
    else if (pattern.type === "ObjectPattern") {
      for (const prop of pattern.properties) {
        if (prop.type === "Property") collectPatternNames(prop.value, chain);
        else if (prop.type === "RestElement") collectPatternNames(prop.argument, chain);
      }
    } else if (pattern.type === "ArrayPattern") {
      for (const element of pattern.elements) collectPatternNames(element, chain);
    } else if (pattern.type === "AssignmentPattern") {
      collectPatternNames(pattern.left, chain);
    } else if (pattern.type === "RestElement") {
      collectPatternNames(pattern.argument, chain);
    }
  }

  visit(ast, [rootScope]);
  return detections;
}

// Raw-text suspicion patterns, used only where a parse failed: a served file
// nobody can parse must not carry write-looking text either.
export const RAW_WRITE_PATTERNS = [
  /\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*location\s*=(?!=)/,
  /(?<![\w$.])location\s*=(?!=)/,
  /\b(?:window|self|globalThis|document|top|parent|frames)\s*\.\s*location\s*\.\s*(?:href|search|hash|pathname|assign|replace)\s*(?:=|\()(?!=)/,
  /(?<![\w$.])location\s*\.\s*(?:href|search|hash|pathname|assign|replace)\s*(?:=|\()(?!=)/,
];

export function rawWriteSuspect(text) {
  return RAW_WRITE_PATTERNS.some((re) => re.test(text));
}
