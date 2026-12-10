import type { ToolCall } from '../../types';

// Live conversation objects own their histories. Recent IDs also support callers
// that reconstruct a tool call rather than keeping the original object.
export default class ToolCallHistory<T> {
  private byCall = new WeakMap<ToolCall, T>();
  private byId = new Map<string, T>();

  get(calls: ToolCall[]): T | undefined {
    for (const call of calls) {
      const value = this.byCall.get(call) ?? this.byId.get(call.id);
      if (value !== undefined) return value;
    }
  }

  remember(calls: Iterable<ToolCall>, value: T) {
    for (const call of calls) {
      this.byCall.set(call, value);
      this.byId.set(call.id, value);
    }
    while (this.byId.size > 100) {
      this.byId.delete(this.byId.keys().next().value!);
    }
  }
}
