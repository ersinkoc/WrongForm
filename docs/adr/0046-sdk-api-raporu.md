# 0046 — SDK API raporu

Durum: Kabul edildi

## Bağlam

SDK'da birden çok public giriş var. Kaynak dosya listesinden üretilen bir rapor, yayımlanan deklarasyonların bir bölümünü kaçırabilir.

## Karar

Paket manifestindeki `exports` girişlerini oku ve derlenmiş `types` dosyalarını tek Markdown raporunda sırala. CI, sürüm kontrolündeki raporu yeniden üretilen içerikle karşılaştırır.

## Sonuçlar

Yeni public girişler rapora dahil olur. İmza değişikliği rapor güncellenene kadar CI'da görünür.
