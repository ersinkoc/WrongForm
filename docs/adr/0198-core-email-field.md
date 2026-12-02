# 0198 — E-posta adresi alanı

Durum: Kabul edildi

## Bağlam

Form sahibi iletişim adresi toplayabilir. Alan, ortak biçim doğrulaması ve mobil e-posta klavyesi kullanır.

## Karar

- E-posta yazımı vld ile doğrulanır. Çevre boşluğu kırpılır, alan adı küçük harfe çevrilir ve yerel bölüm aynen saklanır.
- Eklentinin `pii` bilgisi etkin alan kataloğuna eklenir. İşaretli tipten eklenen alan `sensitive` başlar.
- Adres sahipliği ve geçici adres politikası ayrı teslimat ve doğrulama işlerinde bağlanır.

## Sonuçlar

Adres biçimi ortak motorla çalışır ve düzenleyici hassas alan varsayılanını kaydeder.
