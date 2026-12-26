/**
 * `@hackdesk/plugin/ui/proposed`: the components HackDesk itself is made of, for what a built-in plugin draws in
 * React (RFC 0001, Versioning). It is apart from `@hackdesk/plugin/proposed` so that only a plugin that draws with
 * them loads them.
 */
export { confirmDialog } from '@/components/ConfirmDialogHost';
export { NoteComparisonView } from '@/components/NoteComparisonView';
export { SettingsSection } from '@/components/SettingsPrimitives';
export { Button } from '@/components/ui/button';
export { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
export { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
export { Field, FieldLabel, Input, Textarea } from '@/components/ui/field';
export { RadioGroup, RadioGroupDot, RadioGroupItem } from '@/components/ui/radio-group';
export { Select, SelectContent, SelectItem, SelectLabelValue, SelectTrigger } from '@/components/ui/select';
export { Switch } from '@/components/ui/switch';
export { toast } from '@/components/ui/toast';
export { copyText } from '@/lib/clipboard';
