/**
 * Whether the page waits on the person now, as a listener of
 * `utils/person-wait.js` hears it: `onWaitingOnPerson` tells a new listener
 * the current state at once, and this one stops listening at once.
 */
import { onWaitingOnPerson } from '../../assets/js/utils/person-wait.js';

export function waitingOnPerson() {
  let now = false;
  onWaitingOnPerson(waiting => {
    now = waiting;
  })();
  return now;
}
