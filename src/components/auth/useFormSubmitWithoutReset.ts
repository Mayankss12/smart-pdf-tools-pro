"use client";

import { startTransition, type FormEvent } from "react";

// React empties a form after its action runs, so one wrong password would wipe
// everything typed. Submitting the data ourselves keeps the fields.
export function useFormSubmitWithoutReset(action: (data: FormData) => void) {
  return (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
}
