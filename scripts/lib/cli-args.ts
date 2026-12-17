// Reads a command's arguments the way gh's flag library (spf13/pflag) does, so the guards see the options gh sees:
// `--name value`, `--name=value`, `-x value`, `-xvalue`, `-x=value`, and clusters such as `-sR owner/repo` or
// `-iXPUT`, where a letter that takes a value takes the rest of the cluster or, at its end, the next argument.

export interface Option {
  /** As written: `--repo`, or `-R` for a short letter (also when it came from a cluster). */
  name: string;
  /** Its value, or null for a flag without one. */
  value: string | null;
}

export interface ParsedArgs {
  /** Arguments that are neither options nor option values, in order, with their index in the input. */
  positionals: { value: string; index: number }[];
  options: Option[];
}

/** `takesValue('--repo')`, `takesValue('-R')`: whether that option reads a value. */
export function readArgs(
  args: readonly string[],
  takesValue: (name: string) => boolean,
): ParsedArgs {
  const out: ParsedArgs = { positionals: [], options: [] };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') {
      for (let j = i + 1; j < args.length; j++) out.positionals.push({ value: args[j]!, index: j });
      break;
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(0, eq) : a;
      const value = eq > 0 ? a.slice(eq + 1) : takesValue(name) ? (args[++i] ?? '') : null;
      out.options.push({ name, value });
    } else if (a.startsWith('-') && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const name = `-${a[j]}`;
        if (!takesValue(name)) {
          out.options.push({ name, value: null });
          continue;
        }
        const rest = a.slice(j + 1);
        const value = rest === '' ? (args[++i] ?? '') : rest.startsWith('=') ? rest.slice(1) : rest;
        out.options.push({ name, value });
        break;
      }
    } else out.positionals.push({ value: a, index: i });
  }
  return out;
}

/** A `takesValue` for readArgs from a list of option names. */
export const valueOptions =
  (...names: string[]) =>
  (name: string): boolean =>
    names.includes(name);
