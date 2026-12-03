// The only place that picks a delegation mode (#137, #138): from the conversation's effective
// settings, which hold the project's choice or else the global one. Fixed when the session is created.
import { ClientDelegation } from './client-delegation';
import { ResponsesDelegation } from './responses-delegation';
import type { DelegationDeps, DelegationMode } from './mode';

export type { DelegationDeps, DelegationMode } from './mode';

export function createDelegationMode(deps: DelegationDeps): DelegationMode {
	return deps.settings.delegationMode === 'client'
		? new ClientDelegation(deps)
		: new ResponsesDelegation(deps);
}
