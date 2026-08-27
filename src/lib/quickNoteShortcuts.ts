type KeydownHandler = (event: KeyboardEvent) => boolean;

function isControlKey(event: KeyboardEvent): boolean {
  return event.key === 'Control' || event.code === 'ControlLeft' || event.code === 'ControlRight';
}

function isCtrlV(event: KeyboardEvent): boolean {
  return (event.code === 'KeyV' || event.key.toLowerCase() === 'v')
    && event.ctrlKey
    && !event.altKey
    && !event.metaKey;
}

function isCtrlEnter(event: KeyboardEvent): boolean {
  return event.key === 'Enter'
    && event.ctrlKey
    && !event.shiftKey
    && !event.altKey
    && !event.metaKey;
}

export function createPasteAwareCtrlEnterShortcut(onSubmit: () => void, onPlainEnter: () => void): KeydownHandler {
  let controlPress = 0;
  let pasteControlPress = -1;

  return (event: KeyboardEvent): boolean => {
    if (isControlKey(event)) {
      if (!event.repeat) {
        controlPress += 1;
      }
      return false;
    }

    if (isCtrlV(event)) {
      pasteControlPress = controlPress;
      return false;
    }

    if (!isCtrlEnter(event)) {
      return false;
    }

    if (pasteControlPress === controlPress) {
      // Treat a stale ctrlKey after paste as the ordinary Enter the user intended.
      event.preventDefault();
      event.stopPropagation();
      onPlainEnter();
      return true;
    }

    event.preventDefault();
    event.stopPropagation();
    onSubmit();
    return true;
  };
}
