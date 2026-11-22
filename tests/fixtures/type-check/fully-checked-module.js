// The same line in a module fully checked by name, in a folder that is not, fails.
export const length = 'text'.lenght; // expect TS2551
