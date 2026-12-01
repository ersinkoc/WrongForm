# 0141 — HTTP taslak eşitlemesi ve yerel düzenlemelerin kurtarılması

Durum: Kabul edildi

## Bağlam

İstemci, eksik bir geçmiş üzerinden sıralı ekleme ve taşımaların yeni konumunu güvenle hesaplayamaz. Bir bağlantı kesintisinde son gönderimin sonucu da belirsiz kalabilir.

## Karar

- HTTP taşıması ortak REST istemcisini, tenant kimliğini ve oturuma bağlı CSRF başlığını kullanır. Beş saniyelik bildirim, kesintisiz geçmiş istemesini tetikler. Geçici erişim hatasında sonraki bildirim aynı gönderimi tekrar dener.
- Sunucu veya geçmiş denetimi yeniden eşitleme isterse güncel taslak alınır. Onay makbuzu doğrulanan uçuş işlemi kuyruktan düşer.
- Kalan eski düzenlemeler ve yerel görünüm, yeni taslaktan ayrı kurtarma kayıtları olarak tutulur. Sonucu belirsiz uçuş işaretlenir. Kurtarma kayıtları kullanıcı incelemesi için kullanılabilir.
- Hatalı yanıtlar ve erişim hataları ayrı bildirilir. Bağlantı değişikliği bekleyen istekleri iptal eder.

## Sonuçlar

İstemci güncel taslakla çalışmaya devam eder. Eksik tarihçeye bağlı eski düzenleme niyeti incelenebilir biçimde saklanır.
