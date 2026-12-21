/**
 * How long a person's name or a class name may be (break-ui #11).
 *
 * The forms cap input at this length and migration 305 holds the database to
 * the same number, so a name that skips the form (an API call, an import)
 * cannot be longer either. 100 fits every real name we have seen with room to
 * spare; anything longer breaks every card that shows it.
 */
export const NAME_MAX_LENGTH = 100;
