import React, { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
} from 'react-native';
import { useAppTheme } from '../utils/theme';
import {
  CUSTOM_HEADER_PRESETS,
  CustomHeaderEntry,
  CustomHeaderPresetId,
  MAX_CUSTOM_HEADERS,
  applyCustomHeaderPreset,
  createHeaderRowId,
} from '../utils/customHeaders';
import { useTranslation } from '../i18n';

export interface CustomHeadersEditorProps {
  entries: CustomHeaderEntry[];
  onChange: (next: CustomHeaderEntry[]) => void;
  disabled?: boolean;
  invalidIndices?: number[];
  errorMessage?: string | null;
  testIDPrefix?: string;
}

export const CustomHeadersEditor: React.FC<CustomHeadersEditorProps> = ({
  entries,
  onChange,
  disabled = false,
  invalidIndices = [],
  errorMessage = null,
  testIDPrefix = 'custom-headers',
}) => {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const [revealValues, setRevealValues] = useState(false);

  const invalidSet = new Set(invalidIndices);

  const handlePreset = (presetId: CustomHeaderPresetId) => {
    if (disabled) return;
    onChange(applyCustomHeaderPreset(entries, presetId));
  };

  const handleAddRow = () => {
    if (disabled || entries.length >= MAX_CUSTOM_HEADERS) return;
    onChange([...entries, { id: createHeaderRowId(), name: '', value: '' }]);
  };

  const handleUpdate = (idx: number, field: 'name' | 'value', val: string) => {
    const next = entries.map((item, i) => (i === idx ? { ...item, [field]: val } : item));
    onChange(next);
  };

  const handleRemove = (idx: number) => {
    if (disabled) return;
    onChange(entries.filter((_, i) => i !== idx));
  };

  return (
    <View testID={`${testIDPrefix}-editor`} style={styles.container}>
      <Text style={[styles.hint, { color: theme.colors.textSecondary }]}>
        {t('customHeaders.hint')}
      </Text>

      <View style={styles.presetRow}>
        {CUSTOM_HEADER_PRESETS.map((preset) => (
          <TouchableOpacity
            key={preset.id}
            testID={`${testIDPrefix}-preset-${preset.id}`}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => handlePreset(preset.id)}
            style={[
              styles.presetChip,
              {
                backgroundColor: theme.colors.secondaryButtonBg,
                borderColor: theme.colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.presetChipText, { color: theme.colors.text }]}>
              + {preset.label}
            </Text>
          </TouchableOpacity>
        ))}

        {entries.length > 0 && (
          <TouchableOpacity
            testID={`${testIDPrefix}-toggle-reveal`}
            accessibilityRole="button"
            accessibilityLabel={
              revealValues ? t('customHeaders.hideA11y') : t('customHeaders.revealA11y')
            }
            disabled={disabled}
            onPress={() => setRevealValues((v) => !v)}
            style={[
              styles.presetChip,
              {
                backgroundColor: theme.colors.secondaryButtonBg,
                borderColor: theme.colors.borderStrong,
              },
            ]}
          >
            <Text style={[styles.presetChipText, { color: theme.colors.accent }]}>
              {revealValues ? t('auth.hide') : t('auth.show')}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {entries.map((row, idx) => {
        const isInvalid = invalidSet.has(idx);
        const borderColor = isInvalid ? theme.colors.danger : theme.colors.borderStrong;
        return (
          <View key={row.id || `hdr-fallback-${idx}`} style={styles.row}>
            <TextInput
              testID={`${testIDPrefix}-name-${idx}`}
              accessibilityLabel={t('customHeaders.namePlaceholder')}
              style={[
                styles.input,
                styles.nameInput,
                {
                  backgroundColor: theme.colors.inputBg,
                  borderColor,
                  color: theme.colors.text,
                },
              ]}
              placeholder={t('customHeaders.namePlaceholder')}
              placeholderTextColor={theme.colors.placeholder}
              value={row.name}
              onChangeText={(val) => handleUpdate(idx, 'name', val)}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              editable={!disabled}
            />
            <TextInput
              testID={`${testIDPrefix}-value-${idx}`}
              accessibilityLabel={t('customHeaders.valuePlaceholder')}
              style={[
                styles.input,
                styles.valueInput,
                {
                  backgroundColor: theme.colors.inputBg,
                  borderColor,
                  color: theme.colors.text,
                },
              ]}
              placeholder={t('customHeaders.valuePlaceholder')}
              placeholderTextColor={theme.colors.placeholder}
              value={row.value}
              onChangeText={(val) => handleUpdate(idx, 'value', val)}
              autoCapitalize="none"
              autoCorrect={false}
              spellCheck={false}
              secureTextEntry={!revealValues}
              editable={!disabled}
            />
            <TouchableOpacity
              testID={`${testIDPrefix}-remove-${idx}`}
              accessibilityRole="button"
              accessibilityLabel={t('customHeaders.removeA11y')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              disabled={disabled}
              onPress={() => handleRemove(idx)}
              style={styles.removeBtn}
            >
              <Text style={[styles.removeBtnText, { color: theme.colors.danger }]}>✕</Text>
            </TouchableOpacity>
          </View>
        );
      })}

      {errorMessage ? (
        <Text
          testID={`${testIDPrefix}-error`}
          accessibilityRole="alert"
          style={[styles.errorText, { color: theme.colors.danger }]}
        >
          {errorMessage}
        </Text>
      ) : null}

      {entries.length < MAX_CUSTOM_HEADERS && (
        <TouchableOpacity
          testID={`${testIDPrefix}-add-row`}
          accessibilityRole="button"
          disabled={disabled}
          onPress={handleAddRow}
          style={styles.addBtn}
        >
          <Text style={[styles.addBtnText, { color: theme.colors.accent }]}>
            {t('customHeaders.addRow')}
          </Text>
        </TouchableOpacity>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginTop: 8,
    gap: 8,
  },
  hint: {
    fontSize: 12,
    lineHeight: 16,
  },
  presetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  presetChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    minWidth: 0,
  },
  nameInput: {
    flex: 1,
  },
  valueInput: {
    flex: 1.15,
  },
  removeBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removeBtnText: {
    fontSize: 16,
    fontWeight: '700',
  },
  errorText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  addBtn: {
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  addBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
});
