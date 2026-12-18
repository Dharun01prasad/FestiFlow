import { expect, jest, test } from '@jest/globals';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { parseJoinLink } from '@festiflow/client';
import { ConnectScreen, resolveTarget } from '../src/screens/ConnectScreen';

jest.mock('expo-camera', () => ({ CameraView: () => null, useCameraPermissions: () => [null, jest.fn()] }));

test('manual join link connects to the link origin', async () => {
  const onConnect = jest.fn();
  await render(<ConnectScreen onConnect={onConnect} busy={false} error={null} />);
  await fireEvent.changeText(screen.getByTestId('link'), 'http://192.168.1.20:5173/join/winter-market?stall=cocoa');
  await fireEvent.press(screen.getByTestId('submit-link'));
  expect(onConnect).toHaveBeenCalledWith({ baseUrl: 'http://192.168.1.20:5173', eventId: 'winter-market', stallId: 'cocoa' });
});

test('public tunnel links are refused with an accessible alert', async () => {
  const onConnect = jest.fn();
  await render(<ConnectScreen onConnect={onConnect} busy={false} error={null} />);
  await fireEvent.changeText(screen.getByTestId('link'), 'https://abc.trycloudflare.com/join/winter-market?stall=cocoa');
  await fireEvent.press(screen.getByTestId('submit-link'));
  expect(onConnect).not.toHaveBeenCalled();
  expect(screen.getByTestId('connect-error').props.children).toMatch(/Public tunnels/);
  expect(screen.getByRole('alert')).toBeTruthy();
});

test('emulator override replaces the link host', () => {
  const r = resolveTarget(parseJoinLink('http://192.168.1.20:5173/join/winter-market?stall=cocoa')!, 'http://10.0.2.2:5173');
  expect(r).toEqual({ ok: true, target: { baseUrl: 'http://10.0.2.2:5173', eventId: 'winter-market', stallId: 'cocoa' } });
});

test('plain http on a public host is refused', () => {
  const r = resolveTarget(parseJoinLink('http://example.com/join/winter-market')!, '');
  expect(r.ok).toBe(false);
});

test('non-FestiFlow text is rejected', async () => {
  await render(<ConnectScreen onConnect={jest.fn()} busy={false} error={null} />);
  await fireEvent.changeText(screen.getByTestId('link'), 'hello');
  await fireEvent.press(screen.getByTestId('submit-link'));
  expect(screen.getByTestId('connect-error').props.children).toMatch(/not a FestiFlow join link/);
});
