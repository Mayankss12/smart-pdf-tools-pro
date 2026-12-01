// State for the six code boxes. Each box keeps its own digit, so editing one
// never moves or erases the others.

export const OTP_INPUT_LENGTH = 6;

export function emptyOtp(): string[] {
  return Array.from({ length: OTP_INPUT_LENGTH }, () => "");
}

export function applyOtpInput(
  digits: readonly string[],
  index: number,
  typed: string,
): { digits: string[]; focusIndex: number } {
  const next = [...digits];
  let incoming = typed.replace(/\D/g, "");

  if (!incoming) {
    // Either the box was cleared, or something that is not a digit was typed.
    if (!typed) next[index] = "";
    return { digits: next, focusIndex: index };
  }

  const previous = digits[index] ?? "";

  // Typing into a filled box reports the old digit together with the new one.
  if (previous && incoming.length === 2 && incoming.includes(previous)) {
    incoming = incoming.replace(previous, "");
  }

  // A full code, pasted or filled in by the phone, starts at the first box.
  const start = incoming.length >= OTP_INPUT_LENGTH ? 0 : index;
  const used = incoming.slice(0, OTP_INPUT_LENGTH - start);

  for (let offset = 0; offset < used.length; offset += 1) {
    next[start + offset] = used[offset];
  }

  return {
    digits: next,
    focusIndex: Math.min(start + used.length, OTP_INPUT_LENGTH - 1),
  };
}
