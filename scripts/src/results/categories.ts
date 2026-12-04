/**
 * Benchmark categories. A suite picks one with `@suite({ category: "strings" })`.
 *
 * The compiler plugin warns about unknown categories, and the website shows them in this order. Add new ones at the end
 * (or wherever they read best); never rename a key, since stored catalogs refer to it.
 */
export interface Category {
    key: string;
    label: string;
    description: string;
}

export const CATEGORIES: Category[] = [
    { key: 'strings', label: 'Strings', description: 'Building, searching, splitting and comparing text.' },
    { key: 'arrays', label: 'Arrays', description: 'Creating, filling, clearing and filtering arrays.' },
    { key: 'objects', label: 'Associative arrays', description: 'Creating associative arrays, assigning members, and passing them around.' },
    { key: 'types', label: 'Type checks', description: 'The fastest ways to ask "is this a number / string / array?"' },
    { key: 'numbers', label: 'Numbers & operators', description: 'Arithmetic, comparisons and conversions.' },
    { key: 'functions', label: 'Functions & control flow', description: 'Calling functions, parameters, conditionals and loops.' },
    { key: 'scenegraph', label: 'SceneGraph', description: 'Nodes, fields, components and threads: the cost of talking to the SceneGraph.' },
    { key: 'errors', label: 'Error handling', description: 'What try/catch and throw cost, whether or not anything is thrown.' },
    { key: 'language', label: 'BrighterScript syntax', description: 'How BrighterScript features (ternary, null-coalescing, optional chaining, spread) perform once transpiled.' },
    { key: 'platform', label: 'Roku APIs', description: 'Creating and calling built-in ro* objects like roDeviceInfo, roRegex and roDateTime.' }
];

export function getCategory(key: string) {
    return CATEGORIES.find(x => x.key === key);
}
