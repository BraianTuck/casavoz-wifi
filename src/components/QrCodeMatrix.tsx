import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import QRCode from 'qrcode';
import { Palette } from '../theme/colors';

interface QrCodeMatrixProps {
  value: string;
  size?: number;
}

export const QrCodeMatrix: React.FC<QrCodeMatrixProps> = ({ value, size = 204 }) => {
  const matrix = useMemo(() => {
    if (!value) return null;
    try {
      const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
      const count = qr.modules.size;
      const data = qr.modules.data;
      const rows: boolean[][] = [];
      for (let r = 0; r < count; r++) {
        const row: boolean[] = [];
        for (let c = 0; c < count; c++) {
          row.push(Boolean(data[r * count + c]));
        }
        rows.push(row);
      }
      return { count, rows };
    } catch {
      return null;
    }
  }, [value]);

  if (!matrix) {
    return (
      <View style={[styles.fallbackBox, { width: size, height: size }]}>
        <Text style={styles.fallbackText}>Generando QR...</Text>
      </View>
    );
  }

  const quietZone = 12;
  const innerSize = size - quietZone * 2;
  const cellSize = Math.max(3, Math.floor(innerSize / matrix.count));
  const actualInner = cellSize * matrix.count;

  return (
    <View
      style={[
        styles.qrFrame,
        {
          width: actualInner + quietZone * 2,
          height: actualInner + quietZone * 2,
          padding: quietZone,
        },
      ]}
    >
      {matrix.rows.map((row, rIdx) => (
        <View key={rIdx} style={{ flexDirection: 'row', height: cellSize }}>
          {row.map((dark, cIdx) => (
            <View
              key={cIdx}
              style={{
                width: cellSize,
                height: cellSize,
                backgroundColor: dark ? '#000000' : '#FFFFFF',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  qrFrame: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackBox: {
    backgroundColor: Palette.bgInput,
    borderRadius: 14,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackText: {
    color: Palette.textSecondary,
    fontSize: 12,
  },
});
