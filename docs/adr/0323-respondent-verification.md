# ADR 0323 — Dolduranın e-posta ve telefon alanını doğrula

Durum: Kabul edildi

## Bağlam

Yayımlanmış form bir iletişim alanında doğrulama isteyebilir. Doğrulanmış değerin aynı oturumda değiştirilememesi gerekir.

## Karar

Oturumun kilitli yayınındaki doğrulama alanı ve etkin teslimat kanalı gerekir. Tek kullanımlık altı haneli kod, tenant, oturum, kanal ve rastgele üretim değeriyle kurulumdan türetilmiş HMAC anahtarına bağlanır. Alıcı adresi, aynı kapsam altında mevcut anahtar halkasıyla şifrelenir. Kod 10 dk veya oturum sonuna kadar geçerlidir. Yeniden gönderim aynı kanaldaki önceki kodun yerini alır. Kanal üst düzey, hesaplanmayan bir alana bağlıdır. Her kanalın alanı ayrıdır. Bağlantı alanı önceden kilitlemişse adres kilitli değerle eşleşir. Hazır e-posta kanalı ve açıkça yapılandırılmış telefon kanalı kullanılır.

Oturum satırı denetimde kilitlenir. İki kanal toplamında beş yanlış kod hakkı vardır ve yeniden gönderim sayacı sıfırlamaz. Başlangıç ve kontrol uçları IP başına 30/10 dk alır. Bir oturumda kanal başına saatte üç gönderim mümkündür. Teslim hatası yalnız o üretimi kapatır. Başarıda değer ve kodun kapatılması aynı işlemde yazılır.

Daha sonraki bootstrap ve taslak kaydı, doğrulanmış alanı doğrulanmış değerle kilitler. Gönderim kapısı P3-T07'de yayımlanmış zorunluluğu uygulayacaktır.

Dolduran adrese ait alanın yanından kod ister ve aynı pencerede doğrular. Başarıda güncel yanıtlar korunur ve motor doğrulanmış değer bağlamıyla yeniden kurulur. Görünür alan kilidi ve doğrulama durumu duyurulur.

## Sonuçlar

Kod ve bekleyen alıcı açık metin olarak saklanmaz. Kotayı aşan veya geçersiz kanıt oturumun doğrulanmış alanlarını değiştirmez.
