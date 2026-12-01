# 0159 — Standart sayı alanı

Durum: Kabul edildi

## Bağlam

Sayı alanı veri girişinde birim ve yerel ayırıcı gösterebilir. Kurallar, depolama ve dışa aktarım aynı sayısal değeri kullanır.

## Karar

- Ortak alan tanımı sonlu sayı ister. Boş denetim `null` taşır. Sunucu metni sayıya dönüştürmez.
- Alt ve üst sınır dahildir. Adım alt sınırdan veya sıfırdan ölçülür. Ondalık basamak sınırı isteğe bağlıdır. Sayısal karşılaştırmalar IEEE-754 gösterim hatasına orantılı tolerans tanır.
- Renderer ortak Input'u kullanır. Düzenleme odağında tarayıcının sayı denetimi etkindir. Odak dışında isteğe bağlı yerel ayırıcı gösterilir. Birim açıklamaya eklenir ve kayıt sayısal kalır.

## Sonuçlar

Klavyeyle veri girişi ve sunucu doğrulaması aynı değer sözleşmesini korur. Dışa aktarım ayırıcı veya birim eklemeden sayıyı verir. Yeni istemci bundle'ı eklenti sürümü `0.2.0` ile sunulur.
