# ADR 0244 — Genel sekmesinde yerleşim, baskı ve veri ayarları

Durum: Kabul edildi

## Bağlam

Form tasarımcıları genişlik, satır başlangıcı ve baskı davranışını alan üzerinden belirler. Bu denetimler mobil inceleme panelinde de kullanılmalıdır.

## Karar

Yeni satır anahtarı mevcut yerleşim grubundadır. Baskı ve Gelişmiş, Radix Accordion bölümleridir. Baskı bayrakları ile varsayılan dildeki baskı etiketi tek işlem grubunda uygulanır. Baskı etiketi form dilleri ekranında bir çeviri öğesidir. WFX doğrulaması baskıya ait ifade bağlamını kullanır.

Baskı etiketi bir dil yoluna yazılır. Boş sonucun baskıdaki karşılığı normal alan etiketidir. Diğer dillerin değerleri korunur. Analitik hariç tutma ve hassas cevap işareti cevap alanlarında gösterilir. Node ve varsa blok kimliği ile sürümü okunur.

## Sonuçlar

Yerleşim, baskı ve veri davranışı normal taslak geçmişini ve yayın sınırını kullanır. Baskı ayarlarının tüketimi Faz 4 baskı modeline aittir.
