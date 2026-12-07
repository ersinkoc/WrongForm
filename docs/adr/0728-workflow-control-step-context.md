# ADR 0728 — Akış kontrol adımlarının bağlamı

Durum: Kabul edildi

## Bağlam

Kontrol adımları geçiş koşullarını, dalları ve bekleme zamanını diğer akış adımlarıyla aynı sözleşmede kullanır.

## Karar

Eklenti adımı konaktan aynı akış anlık görüntüsüne bağlı ifade değerlendirmesini ve süre işlevini alır. Koşul adımı eşleşen bir `true` geçişi varsa `true`, aksi durumda `false` sonucunu seçer. Bekleme, hesaplanan tarih şimdi veya geçmişse tamamlanır; gelecekteyse adlandırılmış bir zamanlayıcı oluşturur. Paralel ve birleşme adımları tipli kontrol sonucu döndürür. SDK ile motor, kimlik ve sabit süre doğrulamasını şema paketinden alır.

## Sonuçlar

Eklenti paralel token’lara veya zamanlayıcı kalıcılığına erişmez. Yanlış zamanlayıcı adı sonucu ilerletmez. Yapılandırma, varsayılan değer ve ilan edilen sonuçlar conformance kapsamında denetlenir.
