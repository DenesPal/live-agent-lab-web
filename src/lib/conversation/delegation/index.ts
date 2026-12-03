// The only place that picks a delegation mode. Today there is one; a later mode (client
// delegation, #138) branches here on a setting.
import { ResponsesDelegation } from './responses-delegation';
import type { DelegationDeps, DelegationMode } from './mode';

export type { DelegationDeps, DelegationMode } from './mode';

export function createDelegationMode(deps: DelegationDeps): DelegationMode {
	return new ResponsesDelegation(deps);
}
