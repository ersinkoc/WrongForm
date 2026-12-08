# ADR 0811 — Geçiş anahtarıyla birincil oturum açma

Durum: Kabul edildi

## Bağlam

Kayıtlı, keşfedilebilir bir geçiş anahtarıyla giriş kuruluş rotasına veya kurulum yönetimine ulaşmalıdır.

## Karar

Tarayıcı kanonik WebAuthn origin'inde hesapsız bir kanıt alır. Sunucu aynı RP için kayıtlı anahtarı, beklenen kullanıcı tanıtıcısını ve imza sayacını doğrular. Kanıt tüketimi, sayaç güncellemesi, giriş denetimi ve oturum tek veritabanı işleminde yer alır.

Geçiş anahtarı bu uçta birincil giriş yöntemidir. Kurulumun mevcut MFA gereksinimi gerekiyorsa aynı doğrulama ekranına devam eder. Başarı, normal hesap ve kuruluş oturumuna gider. Hatalı kanıtlar hesap ayrıntısı olmadan reddedilir.

## Sonuçlar

Keşfedilebilir anahtarın sahibi e-posta alanı doldurmadan tarayıcıdan giriş yapabilir. Geçiş anahtarının ikinci faktör olarak kullanımı ayrı bir akışta ele alınır.
