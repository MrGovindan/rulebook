// The type check and tests take no file arguments: a staged change can break an unstaged file that imports it.
export default {
  '*.ts': [
    'oxfmt',
    'oxlint --fix --deny-warnings --disable-nested-config',
    () => 'bun check --no-script',
    () => 'bun test',
    'bun src/main.ts',
  ],
}
