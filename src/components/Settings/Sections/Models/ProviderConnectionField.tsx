import Select from '@/components/ui/Select';
import type { UIConfigField } from '@/lib/config/types';

export default function ProviderConnectionField({
  field,
  value,
  onChange,
}: {
  field: UIConfigField;
  value: string;
  onChange: (value: string) => void;
}) {
  const props = { value, required: field.required, 'aria-label': field.name };
  if (field.type === 'select') {
    return (
      <Select
        {...props}
        onChange={(event) => onChange(event.target.value)}
        options={field.options.map((option) => ({
          label: option.name,
          value: option.value,
        }))}
      />
    );
  }
  return (
    <input
      {...props}
      onChange={(event) => onChange(event.target.value)}
      type={field.type === 'password' ? 'password' : 'text'}
      className="w-full rounded-lg border border-light-200 dark:border-dark-200 bg-light-primary dark:bg-dark-primary px-4 py-3 pr-10 text-[13px] text-black/80 dark:text-white/80 placeholder:text-black/40 dark:placeholder:text-white/40 focus-visible:outline-none focus-visible:border-light-300 dark:focus-visible:border-dark-300 transition-colors disabled:cursor-not-allowed disabled:opacity-60"
      placeholder={'placeholder' in field ? field.placeholder : undefined}
    />
  );
}
