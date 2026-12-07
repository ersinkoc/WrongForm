# ADR 0662 — Kural isteminde sınır ve doğruluk anlamını açıkla

Durum: Kabul edildi

## Bağlam

İlk yerel model koşusu, geçerli ancak yanlış eşik kullanan kurallar ve yalın boolean ile boş değer koşullarında hatalar gösterdi.

## Karar

İkinci istem, seçilen ayarın `true` olduğunda etkinleşmesini, dahil ve hariç sınırları, aralık dışı koşulunu ve açıkça yanlış ile boş değer arasındaki ayrımı örneklerle anlatır. Tek değer üyeliği için kabul edilen WFX yazımını da bildirir.

## Sonuçlar

İstem düzeltmesi aynı tip denetimi ve deterministik açıklama akışından geçer. Gerçek model etkisi ayrı referans koşusunda ölçülür.
