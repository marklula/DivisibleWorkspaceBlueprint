// Model the Primary Navigator independently of the validator's expected state.
export function transition(room, members) {
  if (room.call || room.sharing !== 'Off' || ['offline', 'expired', 'wrong', 'runtime', 'sharing'].includes(room.fault)) return;
  const previous = room.members;
  const targets = members.length ? members : previous;
  if (!targets.length || (previous.length && members.length)) return;
  room.delivery = targets.map(index => ({ index, operation: members.length ? 'Combine' : 'Split' }));
  if (room.fault === 'rejected') return;
  room.members = [...members];
  if (!members.length) room.delay = 0;
}

export function callState(room, active) {
  room.call = active;
  room.sharing = 'Off';
  room.mode = room.defaultMode;
  room.view = [1];
  room.detected = false;
  room.audience = true;
  room.presenter = Boolean(room.hasPresenter);
}

export function cameraInputs(room) {
  return [1, ...room.members.map(i => i + 1)];
}

export function cameraAction(room, action, input) {
  if (!room.call) return;
  const inputs = cameraInputs(room);
  const presenter = room.fault === 'tracking' ? null : room.connector;
  if (action === 'Rooms and Presenter' && !presenter) return;
  if (['Automatic', 'Manual', 'All Rooms Equal', 'Rooms and Presenter'].includes(action)) {
    room.mode = action;
    room.view = action === 'All Rooms Equal' ? inputs : action === 'Rooms and Presenter' ? [...inputs, presenter] : [1];
  }
  if (action === 'Select' && room.mode === 'Manual' && inputs.includes(input)) room.view = [input];
  if (room.mode !== 'Automatic') return;
  if (action === 'Presenter' && presenter && room.presenter) {
    room.detected = true;
    room.view = [presenter];
  }
  if (action === 'Exit') room.detected = false;
  if (action === 'Speak' && inputs.includes(input) && room.audience) {
    room.view = room.detected && presenter && room.presenter ? [presenter, input] : [input];
  }
}
