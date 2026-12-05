// @ts-check

import eslintComments from "@eslint-community/eslint-plugin-eslint-comments";
import eslint from "@eslint/js";
import vitest from "@vitest/eslint-plugin";
import type { ESLint, Rule } from "eslint";
import promise from "eslint-plugin-promise";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import regexp from "eslint-plugin-regexp";
import security from "eslint-plugin-security";
import sonarjs from "eslint-plugin-sonarjs";
import tsdoc from "eslint-plugin-tsdoc";
import unicorn from "eslint-plugin-unicorn";
import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";

const guardedVitestRuleErrors = {
  "vitest/max-nested-describe": "error",
  "vitest/no-interpolation-in-snapshots": "error",
  "vitest/no-large-snapshots": "error",
  "vitest/no-conditional-expect": "error",
  "vitest/no-conditional-tests": "error",
  "vitest/no-commented-out-tests": "error",
  "vitest/no-disabled-tests": "error",
  "vitest/no-duplicate-hooks": "error",
  "vitest/expect-expect": "error",
  "vitest/no-focused-tests": "error",
  "vitest/no-identical-title": "error",
  "vitest/no-import-node-test": "error",
  "vitest/no-mocks-import": "error",
  "vitest/no-restricted-matchers": "error",
  "vitest/no-standalone-expect": "error",
  "vitest/no-test-return-statement": "error",
  "vitest/hoisted-apis-on-top": "error",
  "vitest/no-unneeded-async-expect-function": "error",
  "vitest/prefer-called-with": "error",
  "vitest/prefer-comparison-matcher": "error",
  "vitest/prefer-each": "error",
  "vitest/prefer-equality-matcher": "error",
  "vitest/prefer-expect-resolves": "error",
  "vitest/prefer-import-in-mock": "error",
  "vitest/prefer-strict-boolean-matchers": "error",
  "vitest/prefer-snapshot-hint": "error",
  "vitest/prefer-hooks-in-order": "error",
  "vitest/prefer-hooks-on-top": "error",
  "vitest/require-awaited-expect-poll": "error",
  "vitest/require-local-test-context-for-concurrent-snapshots": "error",
  "vitest/require-to-throw-message": "error",
  "vitest/valid-describe-callback": "error",
  "vitest/valid-expect": "error",
  "vitest/valid-expect-in-promise": "error",
  "vitest/warn-todo": "error",
} as const;

// Compare complete script identities and require reasons for type assertions.
const restrictedSyntax = [
  {
    selector:
      "BinaryExpression[operator=/^[!=]==?$/u]:matches([left.type='MemberExpression'][left.property.name=/^(?:args|codeHash|hashType)$/u], [right.type='MemberExpression'][right.property.name=/^(?:args|codeHash|hashType)$/u], [left.type='MemberExpression'][left.property.value=/^(?:args|codeHash|hashType)$/u], [right.type='MemberExpression'][right.property.value=/^(?:args|codeHash|hashType)$/u])",
    message:
      "Do not compare script identity field by field. Compare whole scripts with Script.eq or by hash.",
  },
  {
    selector:
      "TSAsExpression:not([typeAnnotation.type='TSTypeReference'][typeAnnotation.typeName.name='const']), TSTypeAssertion",
    message:
      "Avoid type assertions. If this cast is justified, add a local ESLint disable with the reason.",
  },
];

// Production-only bans: each pattern below is a shape that exists to satisfy a lint metric or a test double, not a consumer.
const productionRestrictedSyntax = [
  {
    selector:
      "TSTypeReference[typeName.name='Record'][typeArguments.params.0.type='TSStringKeyword'][typeArguments.params.1.type='TSUnknownKeyword']",
    message:
      "Parse untyped input into a declared type at the boundary instead of passing Record<string, unknown> through production code.",
  },
  {
    selector:
      "TSInterfaceDeclaration[id.name=/Dependenc(?:y|ies)$/u], TSTypeAliasDeclaration[id.name=/Dependenc(?:y|ies)$/u]",
    message:
      "An injectable dependency bag exists only to be mocked. Call the real API and test against real resources.",
  },
  {
    selector: "TSPropertySignature[optional=true] > TSTypeAnnotation > TSTypeQuery",
    message:
      "An optional `typeof realFunction` slot is a mock seam. Call the real function directly.",
  },
  {
    // D42: an error class is either an expected outcome a caller must catch by class, which
    // the signature cannot show, or a defect that needs no class of its own.
    selector: "ClassDeclaration[superClass.name='Error']",
    message:
      "Return an expected outcome as { ok: false, reason }; throw a plain Error for a defect.",
  },
  {
    selector:
      // A destructured default carries no annotation of its own, so a default naming a
      // function, lowercase by convention, is caught by name; constants are uppercase.
      "AssignmentPattern[left.typeAnnotation.typeAnnotation.type='TSFunctionType'], AssignmentPattern[right.type='Identifier'][right.name=/^(?!undefined$)[a-z]/u], AssignmentPattern[right.type='MemberExpression'][right.object.name='process'], AssignmentPattern[right.type='CallExpression'][right.callee.object.object.name='process']",
    message:
      "A parameter defaulting to a real implementation or a process global is a mock seam. Read the real value where it is used.",
  },
  // Cell reads go through the SDK's one uncached raw get_cells loop (findCells): CCC's
  // cached iterators and paged scans are never used for financial state.
  {
    selector:
      "CallExpression[callee.property.name=/^(?:findCellsOnChain|findCellsPaged(?:NoCache)?)$/u], CallExpression[callee.property.name='findCells']:not([callee.object.property.name='cache'])",
    message:
      "Read cells through the SDK's findCells helper, never CCC's cached iterators or paged scans.",
  },
];

// rollup deletes a `/* @__PURE__ */` call inside a class static block while keeping the
// class, which silently breaks entities at runtime. Comments are
// not AST nodes, so a selector cannot express this; the rule reads the block's comments.
const noPureInStaticBlock: Rule.RuleModule = {
  meta: {
    type: "problem",
    schema: [],
    messages: { pure: "Do not use a @__PURE__ annotation inside a class static block." },
  },
  create(context): Rule.RuleListener {
    return {
      StaticBlock(node: Rule.Node): void {
        for (const comment of context.sourceCode.getCommentsInside(node)) {
          if (comment.value.includes("@__PURE__")) {
            context.report({ messageId: "pure", node: comment });
          }
        }
      },
    };
  },
};

const localPlugin: ESLint.Plugin = {
  rules: { "no-pure-in-static-block": noPureInStaticBlock },
};

export default defineConfig(
  { ignores: ["**/dist/**"] },
  { linterOptions: { reportUnusedDisableDirectives: "error" } },
  eslint.configs.recommended,
  sonarjs.configs.recommended,
  unicorn.configs.unopinionated,
  regexp.configs["flat/recommended"],
  security.configs.recommended,
  promise.configs["flat/recommended"],
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    files: ["**/*.{ts,tsx,mts}"],
    plugins: {
      "@eslint-community/eslint-comments": eslintComments,
      local: localPlugin,
      tsdoc,
    },
    rules: {
      "array-callback-return": "error",
      curly: "error",
      eqeqeq: "error",
      "no-duplicate-imports": "error",
      "no-else-return": "error",
      "no-console": ["error", { allow: ["error"] }],
      "no-lonely-if": "error",
      "no-shadow": "off",
      "no-use-before-define": "off",
      "no-param-reassign": ["error", { props: true }],
      "no-promise-executor-return": "error",
      "object-shorthand": "error",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@ickb/*/src/*", "../*/src/*", "../../*/src/*"],
              message:
                "Import through package public exports instead of another package's src tree.",
            },
          ],
        },
      ],
      "no-self-compare": "error",
      "no-template-curly-in-string": "error",
      "no-unmodified-loop-condition": "error",
      "no-useless-return": "error",
      "prefer-template": "error",
      "no-restricted-syntax": ["error", ...restrictedSyntax],
      "local/no-pure-in-static-block": "error",
      "security/detect-object-injection": "off",
      "sonarjs/destructuring-assignment-syntax": "error",
      "sonarjs/nested-control-flow": "error",
      "sonarjs/prefer-immediate-return": "error",
      "tsdoc/syntax": "error",
      "promise/no-multiple-resolved": "error",
      "regexp/no-super-linear-move": "error",
      "@eslint-community/eslint-comments/no-restricted-disable": [
        "error",
        "@eslint-community/eslint-comments/no-restricted-disable",
        "@eslint-community/eslint-comments/no-unlimited-disable",
        "@eslint-community/eslint-comments/no-use",
        "@eslint-community/eslint-comments/require-description",
        "sonarjs/comment-regex",
        ...Object.keys(guardedVitestRuleErrors),
      ],
      "@eslint-community/eslint-comments/no-unlimited-disable": "error",
      "@eslint-community/eslint-comments/no-use": [
        "error",
        { allow: ["eslint-disable-next-line"] },
      ],
      "@eslint-community/eslint-comments/require-description": "error",
      "unicorn/no-duplicate-if-branches": "error",
      "unicorn/no-duplicate-set-values": "error",
      "unicorn/no-mismatched-map-key": "error",
      "unicorn/no-return-array-push": "error",
      "unicorn/no-negated-condition": "off",
      "unicorn/no-unreadable-array-destructuring": "off",
      "unicorn/number-literal-case": "off",
      "unicorn/numeric-separators-style": "off",
      // Unicorn 76 broadened this rule to a guard clause before the final return, which
      // would turn a chain of guard clauses into an if followed by a ternary.
      "unicorn/prefer-ternary": "off",
      "@typescript-eslint/consistent-type-imports": [
        "error",
        {
          prefer: "type-imports",
        },
      ],
      "@typescript-eslint/consistent-type-exports": "error",
      "@typescript-eslint/array-type": ["error", { default: "array-simple" }],
      "@typescript-eslint/consistent-return": "error",
      "@typescript-eslint/default-param-last": "error",
      "@typescript-eslint/explicit-member-accessibility": [
        "error",
        {
          accessibility: "explicit",
          overrides: { constructors: "no-public" },
        },
      ],
      "@typescript-eslint/explicit-function-return-type": "error",
      "@typescript-eslint/method-signature-style": "error",
      "@typescript-eslint/no-dupe-class-members": "error",
      "@typescript-eslint/no-import-type-side-effects": "error",
      "@typescript-eslint/no-loop-func": "error",
      "@typescript-eslint/no-redeclare": ["error", { ignoreDeclarationMerge: true }],
      "@typescript-eslint/no-shadow": ["error", { hoist: "never" }],
      "@typescript-eslint/no-unsafe-type-assertion": "error",
      "@typescript-eslint/no-unnecessary-parameter-property-assignment": "error",
      "@typescript-eslint/no-unnecessary-qualifier": "error",
      "@typescript-eslint/no-use-before-define": [
        "error",
        {
          classes: false,
          enums: false,
          functions: false,
          ignoreTypeReferences: true,
          typedefs: false,
          variables: true,
        },
      ],
      "@typescript-eslint/no-useless-empty-export": "error",
      "@typescript-eslint/prefer-enum-initializers": "error",
      "@typescript-eslint/prefer-readonly": "error",
      "@typescript-eslint/require-array-sort-compare": "error",
      "@typescript-eslint/promise-function-async": ["error", { allowAny: false }],
      "@typescript-eslint/return-await": ["error", "in-try-catch"],
      "@typescript-eslint/strict-boolean-expressions": [
        "error",
        {
          allowAny: false,
          allowNullableBoolean: false,
          allowNullableEnum: false,
          allowNullableNumber: false,
          allowNullableObject: false,
          allowNullableString: false,
          allowNumber: false,
          allowString: false,
        },
      ],
      "@typescript-eslint/strict-void-return": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
    },
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["{sdk,sdk/node,interface}/src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...restrictedSyntax,
        ...productionRestrictedSyntax,
      ],
      // ES2023 is the floor of the stack: bundlers still target Safari 16.4 to 17.3 by
      // default, and a send that then throws leaves its hash pending.
      "unicorn/prefer-promise-with-resolvers": "off",
      "no-restricted-properties": [
        "error",
        {
          object: "Promise",
          property: "withResolvers",
          message: "ES2024; use new Promise so Safari 16.4 to 17.3 keeps working.",
        },
      ],
    },
  },
  {
    // The README examples print what each call returns, as a reader runs them.
    files: ["sdk/examples/**/*.ts"],
    rules: { "no-console": "off" },
  },
  {
    // Where the 100% coverage thresholds apply, nothing may opt a branch out of them.
    files: ["sdk/**/*.ts"],
    rules: {
      "sonarjs/comment-regex": [
        "error",
        {
          regularExpression: String.raw`\b(?:istanbul|c8|v8|coverage)[\s_-]*i[\s_-]*g[\s_-]*n[\s_-]*o[\s_-]*r[\s_-]*e\b`,
          flags: "iu",
          message: "Coverage ignore comments are not allowed.",
        },
      ],
    },
  },
  {
    files: [
      "sdk/src/order/info.ts",
      "sdk/src/order/order_data.ts",
      "sdk/src/order/ratio.ts",
      "sdk/src/order/relative.ts",
    ],
    rules: {
      "@typescript-eslint/method-signature-style": "off",
    },
  },
  {
    files: ["scripts/**/*.ts", "sdk/node/**/*.ts"],
    rules: {
      // The actors beside the SDK drive its internal functions by relative import; the
      // package barrel stays the one public entry.
      "no-restricted-imports": "off",
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    files: [
      "interface/src/**/*.ts",
      "interface/src/**/*.tsx",
      "interface/test/**/*.ts",
      "interface/test/**/*.tsx",
    ],
    plugins: {
      ...reactHooks.configs.flat["recommended-latest"].plugins,
      ...reactRefresh.configs.recommended.plugins,
    },
    rules: {
      ...reactHooks.configs.flat["recommended-latest"].rules,
      ...reactRefresh.configs.recommended.rules,
    },
  },
  {
    files: ["scripts/**/*.ts", "{sdk,sdk/node,testkit,interface}/test/**/*.{ts,tsx}"],
    rules: {
      // This rule flags only paths constructed by the repository in scripts and tests.
      "security/detect-non-literal-fs-filename": "off",
    },
  },
  {
    files: ["{sdk,sdk/node,testkit,interface}/test/**/*.{ts,tsx}"],
    plugins: {
      vitest,
    },
    rules: {
      "no-restricted-imports": "off",
      ...guardedVitestRuleErrors,
      "vitest/max-nested-describe": ["error", { max: 3 }],
      "vitest/no-restricted-matchers": [
        "error",
        {
          toBeDefined:
            "Avoid toBeDefined. Assert a concrete value, or use a throwing guard before concrete assertions.",
          "resolves.toBeDefined":
            "Avoid resolves.toBeDefined. Await the call and assert concrete behavior.",
        },
      ],
      "vitest/prefer-snapshot-hint": ["error", "always"],
      "vitest/expect-expect": [
        "error",
        {
          assertFunctionNames: [
            "expect",
            "expectDefaultPageSizeScan",
            "expectDirectPlusOrder",
            "expectIckbToCkbDirectPlusOrder",
            "expectRealBaseTransactionEffects",
            "expectSharedPageSizeForCapacityAndWithdrawalScans",
            "expectCustomPageSizeThroughL1StateLoading",
          ],
        },
      ],
    },
  },
  {
    // A config module is evaluated for the value it builds; the rule targets libraries.
    files: ["**/*.config.{ts,mts}"],
    rules: { "unicorn/no-top-level-side-effects": "off" },
  },
  {
    // The oracle's independence from the SDK is a dependency-cruiser rule.
    files: ["testkit/src/contract_oracle.ts"],
    linterOptions: { noInlineConfig: true },
    rules: {
      // The oracle mirrors deployed Rust control flow; restructuring it for this metric harms auditability.
      "sonarjs/cognitive-complexity": "off",
    },
  },
);
