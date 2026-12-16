// Loaded before every Vitest file. Marks the process as a test run so that:
// - loadConfig/assertSafeLibraryRoot refuse any folder outside the OS temp dir;
// - the real Mac Trash adapter refuses to run.
process.env.DL_TEST = '1';
process.env.NODE_ENV = 'test';
// Never let a developer's environment point tests at a real library.
delete process.env.DL_LIBRARY_ROOT;
