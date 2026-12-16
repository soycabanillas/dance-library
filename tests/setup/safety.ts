// Loaded before every Vitest file. Marks the process as a test run so that:
// - loadConfig/assertSafeLibraryRoot refuse any folder outside the OS temp dir;
// - the real Mac Trash adapter refuses to run.
process.env.DL_TEST = '1';
process.env.NODE_ENV = 'test';
// Never let a developer's environment point tests at a real library.
delete process.env.DL_LIBRARY_ROOT;
// Git sets GIT_DIR, GIT_INDEX_FILE and others while it runs a hook (the pre-commit hook runs the tests). Tests that
// run git in a temp folder must reach that folder, never this repository.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
