# ADR 0457 — Dolduranın gönderim sonrası düzenleme penceresi

Durum: Kabul edildi

## Bağlam

Bir form, gönderim alındısında süreli düzenleme bağlantısına izin verebilir. Gönderim ilk yayına, ilk doldurma bağlamına ve kaydedilmiş dosyalara bağlıdır.

## Karar

Mevcut alındı kanıtı tek bir yanıtın edit özetine ve bitiş zamanına bağlanır. Geçerli kanıt önce yanıtın kuruluş kapsamını bulur. Her okuma ve yazma o kapsamda kanıtı, süreyi ve etkin kaydı yeniden denetler. Geçersiz, geçmiş veya kaldırılmış kayıt aynı yetkilendirme hatasını döndürür.

Düzenleme, özgün yayın ve ilk doldurma bağlamıyla doğrulanır. Kayıt güncel yanıt revizyonunu ister ve aynı işlemde dolduran aktörüyle değişiklik geçmişi yazar. Kilitli değerler, kimlik doğrulamaları, ekler ve teslim adresi korunur. İstemciye düzenleme için gerekli bağlam ve bitiş zamanı verilir. Bağlantı süre içinde yeniden kullanılabilir.

## Sonuçlar

Asıl düzenleme penceresi, düzeltme istekleri için geliştirilecek alan kapsamından bağımsızdır. Yanıt biçimi yönetim verisi veya depolama anahtarı içermez.
