function offsetOf(text: string, line: number, column: number): number | undefined {
  let offset = 0;
  for (let currentLine = 1; currentLine < line; currentLine++) {
    const newline = text.indexOf('\n', offset);
    if (newline === -1) return;
    offset = newline + 1;
  }
  return offset + column - 1;
}

export { offsetOf };
