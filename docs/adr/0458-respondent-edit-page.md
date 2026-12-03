# ADR 0458 — Dolduranın düzenleme sayfası

Durum: Kabul edildi

## Bağlam

Süreli düzenleme uçları, yayımlanmış formun alındısından erişilmelidir. Editör çalışmayı sürdürürken normal form alanları ve yayın kilitleri kullanılmalıdır.

## Karar

Alındı, yayın metinli onayda düzenleme bağlantısına izin verdiğinde ve süresi tanımlı kanıt verildiğinde `/e/:editToken` bağlantısını gösterir. Sayfa özel veriyi HTML içine basmadan özgün yayının runtime import map'ini açar. Tarayıcı yalnız aynı tenant kapsamındaki süreli düzenleme uçlarından bağlam ve revizyonu alır. Doğrulanmış özel alan adında aynı tenant kontrolü geçerlidir.

Düzenleme ekranında kaydetme, süre ve doğrulama durumu görülür. Kilitli değerler ve ekler salt okunur. Canlı kaynaklar süreli düzenleme uçlarıyla açılır. [ADR 0459](0459-respondent-edit-contributions.md).

## Sonuçlar

Başarılı düzenlemenin ardından sürüm elde kalır ve pencere içinde başka bir kayıt yapılabilir. Geçersiz bağlantı ve eski revizyon anlaşılır hata ve tekrar deneme durumuyla görünür.
