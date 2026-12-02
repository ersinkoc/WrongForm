# 0231 — Form başlığı ve ayırıcı

Durum: Kabul edildi

## Bağlam

Form tasarımında içerik ve cevap denetimleri ayrı amaçlara hizmet eder. Bir başlığın veya ayırıcının cevap anahtarı üretmesi gereksizdir.

## Karar

- `core-display` birinci parti eklentisi Başlık ve Ayırıcıyı palete ekler. Düğümler `kind: display` taşır ve cevap anahtarı içermez.
- Başlık, Alan seçenekleri'nden düzenlenen yerelleştirilmiş düz metni ve 1–4 arası gerçek HTML başlık seviyesini kullanır. Varsayılan seviye 2'dir. Ayırıcı semantik yatay çizgi çizer.
- Runtime SDK'sı `registerDisplayRenderer` ile içerik bileşenini, kayıtlı tür ve sürümle ilişkilendirir. Tasarım ve önizleme aynı çizeri kullanır.
- `core-display` standart dağıtımda kurulur, yeni ve demo kuruluşun paletinde etkinleştirilir.

## Sonuçlar

İçerik elemanları normal taslak geçmişi, yerleşim ve yayın denetiminden geçer. Cevap dizisine veri eklemez.
